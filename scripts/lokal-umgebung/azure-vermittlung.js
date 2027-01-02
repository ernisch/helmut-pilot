"use strict";

const http = require("node:http");
const https = require("node:https");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync, fork } = require("node:child_process");
const { randomBytes, timingSafeEqual } = require("node:crypto");
const { once } = require("node:events");
const { kosten } = require("../../lib/helmut/betriebskosten-budget");
const { baueResponsesUrl } = require("../../lib/helmut/azure-endpunkt");
const { kiProviderTimeoutMs } = require("../../lib/helmut/verstehen-restzeit");

const MAX_BYTES = 1024 * 1024;
const WEG = "/openai/v1/responses";
const AUSGABE = 8000;
const MODELLHEADER = "x-ms-served-model";
const ZAHLENHEADER = [
  "x-ratelimit-limit-requests", "x-ratelimit-limit-tokens",
  "x-ratelimit-remaining-requests", "x-ratelimit-remaining-tokens"
];
const ZEITHEADER = ["x-ratelimit-reset-requests", "x-ratelimit-reset-tokens", "retry-after", "retry-after-ms"];
const KENNUNGSHEADER = ["apim-request-id", "x-ms-request-id", "x-ms-correlation-request-id", "x-request-id"];
const PROVIDERCODES = new Set([
  "429", "500", "502", "503", "TooManyRequests", "RateLimitExceeded", "rate_limit_exceeded", "insufficient_quota",
  "BadRequest", "invalid_request_error", "DeploymentNotFound", "Unauthorized", "Forbidden", "ServiceUnavailable", "content_filter"
]);
const ANTWORTGRUENDE = new Set([
  "azure-lokal-antwortgrenze", "azure-lokal-antwort-unvollstaendig", "azure-lokal-antwort-json-ungueltig",
  "azure-lokal-modellstatus-unbestaetigt", "azure-lokal-modellangabe-fehlt",
  "azure-lokal-modellversion-abweichend", "azure-lokal-verbrauch-unbestaetigt"
]);

function sichereAntwortheader(header = {}) {
  const gruppen = [
    [ZAHLENHEADER, /^\d{1,14}$/],
    [ZEITHEADER, /^\d{1,10}(?:\.\d{1,3})?(?:ms|s|m)?$/],
    [KENNUNGSHEADER, /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i],
    [[MODELLHEADER], /^[a-z0-9][a-z0-9.-]{0,100}-\d{4}-\d{2}-\d{2}$/]
  ];
  return Object.fromEntries(gruppen.flatMap(([namen, form]) => namen.flatMap(name => {
    const wert = header[name];
    return typeof wert === "string" && form.test(wert) ? [[name, wert]] : [];
  })));
}

function azureFehlercode(body) {
  try {
    const code = JSON.parse(body)?.error?.code;
    if (typeof code === "number") return PROVIDERCODES.has(String(code)) ? String(code) : undefined;
    return PROVIDERCODES.has(code) ? code : undefined;
  } catch { return undefined; }
}

async function liesBytes(stream) {
  const teile = [];
  let bytes = 0;
  for await (const teil of stream) {
    bytes += teil.length;
    if (bytes > MAX_BYTES) throw Error("azure-lokal-antwortgrenze");
    teile.push(teil);
  }
  return Buffer.concat(teile);
}

function fachanfrage(bytes, model) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_BYTES) return null;
  try {
    const b = JSON.parse(bytes);
    const format = b?.text?.format, felder = format?.schema?.properties;
    if (b.model !== model || typeof b.input !== "string" || !b.input.trim()
      || !Number.isSafeInteger(b.max_output_tokens) || b.max_output_tokens < 1 || b.max_output_tokens > AUSGABE
      || Object.keys(b).sort().join() !== "input,max_output_tokens,model,reasoning,text"
      || !["minimal", "low", "medium"].includes(b.reasoning?.effort)
      || format?.type !== "json_schema" || typeof format.strict !== "boolean"
      || !felder || typeof felder !== "object") return null;
    const art = felder.was_ist_passiert ? "artikel" : felder.paragraphs ? "lage"
      : felder.ersatz ? "lage-ergaenzung" : felder.pruefungen && felder.vergleiche ? "quellenpruefung" : null;
    return art ? { art, ausgabe: b.max_output_tokens } : null;
  } catch { return null; }
}

function ablehnung(status, grund) {
  return { status, body: Buffer.from(JSON.stringify({ error: { code: grund } })) };
}

function lageAbsatzHash(absätze) {
  if (!Array.isArray(absätze) || !absätze.length || absätze.some(p =>
    typeof p.text !== "string" || !p.text.trim() || typeof p.quelle_id !== "string" || !p.quelle_id)) return null;
  return require("crypto").createHash("sha256").update(JSON.stringify(absätze.map(p =>
    [p.quelle_id, p.text.replace(/\s+/gu, " ").trim()]))).digest("hex");
}

function jsonOderNull(text) {
  try { return JSON.parse(text); } catch { return null; }
}

function anfragen(freigabe, buchen, senden, jetzt = Date.now) {
  let anfragen = 0, reserve = 0, offen = false;
  return async (bytes, signal) => {
    const fach = fachanfrage(bytes, freigabe.model);
    if (!fach) return ablehnung(400, "azure-lokal-anfrage-gesperrt");
    if (jetzt() >= freigabe.bis || signal?.aborted || offen)
      return ablehnung(403, "azure-lokal-lauf-gesperrt");
    const vollreserve = kosten(400000, fach.ausgabe);
    // Kleine einmalige Freigaben sind auf kurze, strukturierte Wire-Pakete
    // beschränkt. Reserve: zweimal die vollständigen UTF-8-Bytes plus 8192
    // Tokens Protokollpuffer. Die Produktionsbuchung bleibt vollständig separat.
    const drahtBytes = azureDrahtpaket(bytes, freigabe).length;
    const maxEingabe = freigabe.budgetMicroUsd < vollreserve && drahtBytes <= 65536
      ? 2 * drahtBytes + 8192 : 400000;
    const maximal = kosten(maxEingabe, fach.ausgabe);
    if (anfragen >= freigabe.maxAufrufe || reserve + maximal > freigabe.budgetMicroUsd) {
      buchen({ phase: "abgewiesen", grund: "testbudget" });
      return ablehnung(429, "azure-lokal-testbudget-ausgeschoepft");
    }
    offen = true;
    const nr = ++anfragen;
    reserve += maximal;
    // Vor I/O dauerhaft verbuchen. Bei unbekanntem Ausgang bleibt die
    // Vollreserve gebunden.
    const reviewZeile = fach.art === "quellenpruefung"
      && JSON.parse(bytes).input.split("\n").find(z => z.startsWith("ABSAETZE: "));
    const reviewAbsatzHash = reviewZeile && lageAbsatzHash(jsonOderNull(reviewZeile.slice("ABSAETZE: ".length)));
    buchen({ phase: "reserviert", nr, art: fach.art, maximal, maxAusgabeTokens: fach.ausgabe, anfrageBytes: bytes.length,
      maxEingabeTokens: maxEingabe, ...(reviewAbsatzHash ? { reviewAbsatzHash } : {}) });
    if (jetzt() >= freigabe.bis || signal?.aborted) {
      buchen({ phase: "nicht-gesendet", nr });
      offen = false;
      return ablehnung(403, "azure-lokal-lauf-gesperrt");
    }
    let antwortbeleg = { status: null };
    try {
      const r = await senden(bytes, signal);
      antwortbeleg = { status: r.status, antwortheader: sichereAntwortheader(r.antwortheader) };
      if (r.status !== 200) {
        buchen({ phase: "unklar", nr, ...antwortbeleg, providercode: azureFehlercode(r.body) });
        return ablehnung(r.status >= 400 && r.status <= 599 ? r.status : 502, "azure-lokal-providerstatus");
      }
      let antwort;
      try { antwort = JSON.parse(r.body); } catch { throw Error("azure-lokal-antwort-json-ungueltig"); }
      if (typeof antwort?.id === "string" && /^resp_[a-zA-Z0-9_-]{1,100}$/.test(antwort.id))
        antwortbeleg.antwortId = antwort.id;
      const modellstatus = antwort?.status;
      if (["completed", "incomplete", "queued", "in_progress", "failed", "cancelled"].includes(modellstatus))
        antwortbeleg.modellstatus = modellstatus;
      if (!["completed", "incomplete"].includes(modellstatus)) throw Error("azure-lokal-modellstatus-unbestaetigt");
      if (antwort.model == null || antwort.model === "") throw Error("azure-lokal-modellangabe-fehlt");
      // Azure Responses kann im Body den Deploymentnamen liefern. In diesem
      // Fall muss der Versionsnachweis aus derselben HTTP-Antwort kommen.
      const istDeploymentname = antwort.model === freigabe.testDeployment;
      const modellversion = r.bedientesModell === undefined && !istDeploymentname ? antwort.model : r.bedientesModell;
      if ((!istDeploymentname && antwort.model !== freigabe.replyModel) || modellversion !== freigabe.replyModel)
        throw Error("azure-lokal-modellversion-abweichend");
      const usage = antwort.usage;
      if (!usage || usage.output_tokens > fach.ausgabe || usage.input_tokens > maxEingabe
        || (usage.total_tokens !== undefined && usage.total_tokens !== usage.input_tokens + usage.output_tokens))
        throw Error("azure-lokal-verbrauch-unbestaetigt");
      let microUsd;
      try { microUsd = kosten(usage.input_tokens, usage.output_tokens); }
      catch { throw Error("azure-lokal-verbrauch-unbestaetigt"); }
      const begrenzung = antwort.incomplete_details?.reason;
      const entwurfText = fach.art === "lage" && antwort.output?.flatMap(o => o.content || [])
        .find(o => o.type === "output_text")?.text;
      const entwurfAbsatzHash = entwurfText && lageAbsatzHash(jsonOderNull(entwurfText)?.paragraphs);
      buchen({ phase: "bestaetigt", nr, microUsd, ...antwortbeleg,
        ...(entwurfAbsatzHash ? { entwurfAbsatzHash } : {}),
        ...(["max_output_tokens", "content_filter"].includes(begrenzung) ? { begrenzung } : {}) });
      reserve += microUsd - maximal;
      offen = false;
      return r;
    } catch (error) {
      const grund = ANTWORTGRUENDE.has(error?.message) ? error.message : "azure-lokal-antwort-oder-transport-unklar";
      buchen({ phase: "unklar", nr, ...antwortbeleg, grund });
      return ablehnung(502, "azure-lokal-ausgang-unklar");
    }
  };
}

function schluessel(endpoint) {
  const konto = new URL(endpoint).hostname;
  try {
    const key = execFileSync("/usr/bin/security", ["find-generic-password", "-s", "helmut-lokal-azure:" + konto, "-w"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 5000 }).trim();
    if (/^[A-Za-z0-9._-]{20,256}$/.test(key)) return key;
  } catch { /* Fehler ohne Ausgabe von Schlüsselbunddetails */ }
  throw Error("azure-lokal-testschluessel-fehlt");
}

async function liesAzureAntwort(res) {
  const body = await liesBytes(res);
  if (!res.complete) throw Error("azure-lokal-antwort-unvollstaendig");
  return { status: res.statusCode, body, antwortheader: sichereAntwortheader(res.headers),
    bedientesModell: res.headers?.[MODELLHEADER] };
}

function azureSenden(endpoint, key, bis) {
  const url = baueResponsesUrl(endpoint);
  return async (bytes, signal) => {
    const rest = bis - Date.now();
    if (rest <= 0 || signal.aborted) throw Error("azure-lokal-lauf-gesperrt");
    const frist = AbortSignal.timeout(Math.min(kiProviderTimeoutMs(), rest));
    return new Promise((resolve, reject) => {
      const r = https.request(url, { method: "POST", agent: false, signal: AbortSignal.any([signal, frist]),
        headers: { "content-type": "application/json", "content-length": bytes.length, "api-key": key } },
      res => liesAzureAntwort(res).then(resolve, reject));
      r.on("error", reject);
      r.end(bytes);
    });
  };
}

function azureDrahtpaket(bytes, freigabe) {
  // Das API-Feld model adressiert das Deployment. Nur diesen Routingwert
  // uebersetzen; Prompt, Schema, Reasoning- und Tokenparameter bleiben gleich.
  return freigabe.testDeployment === freigabe.model ? bytes
    : Buffer.from(JSON.stringify({ ...JSON.parse(bytes), model: freigabe.testDeployment }));
}

function stimmt(token, erwartung) {
  return typeof token === "string" && /^[0-9a-f]{64}$/.test(token)
    && timingSafeEqual(Buffer.from(token), Buffer.from(erwartung));
}

async function dienst(freigabe) {
  const key = schluessel(freigabe.testEndpoint);
  const ordner = path.dirname(freigabe.journal);
  fs.mkdirSync(ordner, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(ordner);
  if (fs.realpathSync(ordner) !== ordner || !stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077))
    throw Error("azure-lokal-journal-nicht-privat");
  const fd = fs.openSync(freigabe.journal, "wx", 0o600);
  const buchen = zeile => {
    fs.writeFileSync(fd, JSON.stringify({ ...zeile, zeit: new Date().toISOString() }) + "\n");
    fs.fsyncSync(fd);
  };
  buchen({ phase: "freigegeben", hash: freigabe.hash, commit: freigabe.commit,
    budgetMicroUsd: freigabe.budgetMicroUsd, maxAufrufe: freigabe.maxAufrufe });
  const sende = azureSenden(freigabe.testEndpoint, key, freigabe.bis);
  const fachaufruf = anfragen(freigabe, buchen, (bytes, signal) => sende(azureDrahtpaket(bytes, freigabe), signal));
  const token = randomBytes(32).toString("hex");
  const server = http.createServer({ requestTimeout: 5000, headersTimeout: 5000 }, async (req, res) => {
    const abbruch = new AbortController();
    res.on("close", () => abbruch.abort());
    let r;
    try {
      r = req.method === "POST" && req.url === WEG && stimmt(req.headers["x-helmut-lokal-freigabe"], token)
        ? await fachaufruf(await liesBytes(req), abbruch.signal) : ablehnung(403, "azure-lokal-zugang-gesperrt");
    } catch { r = ablehnung(502, "azure-lokal-vermittlung-fehler"); }
    if (!res.destroyed) res.writeHead(r.status, { "content-type": "application/json" }).end(r.body);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  process.send({ port: server.address().port, token });
}

async function starteAzure(datei, freigabe) {
  const child = fork(__filename, [], { execArgv: [], env: { HOME: process.env.HOME, PATH: "/usr/bin:/bin" },
    stdio: ["ignore", "ignore", "ignore", "ipc"] });
  async function stoppe() {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
    const beendet = once(child, "exit");
    if (child.connected) child.disconnect();
    else child.kill();
    await beendet;
  }
  let timer;
  try {
    const meldung = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Error("azure-lokal-startzeit")), 8000);
      child.once("error", () => reject(Error("azure-lokal-startfehler")));
      child.once("exit", () => reject(Error("azure-lokal-vermittlung-beendet")));
      child.once("message", resolve);
      child.send({ datei, hash: freigabe.hash });
    });
    if (meldung.grund) throw Error(meldung.grund);
    return { ...meldung, model: freigabe.model, budgetMicroUsd: freigabe.budgetMicroUsd, stoppe };
  } catch (error) {
    await stoppe();
    throw error;
  } finally { clearTimeout(timer); }
}

function bericht(freigabe) {
  const zeilen = fs.readFileSync(freigabe.journal, "utf8").trim().split("\n").map(z => JSON.parse(z));
  const reserviert = zeilen.filter(z => z.phase === "reserviert"), fertig = zeilen.filter(z => z.phase === "bestaetigt");
  const nichtGesendet = zeilen.filter(z => z.phase === "nicht-gesendet").length;
  const bestaetigteNr = new Set(fertig.map(z => z.nr));
  const bestaetigtMicroUsd = fertig.reduce((n, z) => n + z.microUsd, 0);
  const providerFehler = zeilen.filter(z => z.phase === "unklar" && Number.isInteger(z.status) && z.status >= 400 && z.status <= 599)
    .map(z => z.status);
  const antwortbelege = zeilen.filter(z => z.phase === "bestaetigt" || z.phase === "unklar")
    .map(({ nr, status, providercode, modellstatus, begrenzung, antwortheader, antwortId, grund }) =>
      ({ nr, status, providercode, modellstatus, begrenzung, antwortheader, antwortId, grund }));
  const entwurf = fertig.find(z => z.entwurfAbsatzHash);
  const review = reserviert.find(z => z.reviewAbsatzHash && z.nr > (entwurf?.nr ?? Infinity) && bestaetigteNr.has(z.nr));
  return { modus: "azure", anfragen: reserviert.length, bestaetigt: fertig.length,
    unbekannt: reserviert.length - fertig.length - nichtGesendet, nichtGesendet,
    art: reserviert.filter(z => bestaetigteNr.has(z.nr)).map(z => z.art), budgetMicroUsd: freigabe.budgetMicroUsd,
    providerFehler, antwortbelege,
    lageNachweis: { entwurf: entwurf?.entwurfAbsatzHash || null, review: review?.reviewAbsatzHash || null },
    budgetstopp: zeilen.some(z => z.phase === "abgewiesen" && z.grund === "testbudget"),
    gebundenMicroUsd: bestaetigtMicroUsd + reserviert.filter(z => !bestaetigteNr.has(z.nr)).reduce((n, z) => n + z.maximal, 0),
    bestaetigtMicroUsd };
}

if (require.main === module && process.send) {
  process.once("disconnect", () => process.exit(0));
  process.once("message", async ({ datei, hash }) => {
    try {
      const { ROOT } = require("./werkzeuge");
      const git = args => execFileSync("/usr/bin/git", ["-c", "core.fsmonitor=false", ...args],
        { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
      const f = require("./azure-freigabe").leseFreigabe(datei, { commit: git(["rev-parse", "HEAD"]), arbeitsbereich: fs.realpathSync(ROOT) });
      if (f.hash !== hash || git(["status", "--porcelain", "--untracked-files=no"])) throw Error("azure-lokal-bindung");
      await dienst(f);
    } catch (error) {
      const grund = error.code === "EEXIST" ? "azure-lokal-freigabe-verbraucht"
        : error.message === "azure-lokal-testschluessel-fehlt" ? error.message : "azure-lokal-startfehler";
      process.send({ grund }, () => process.exit(1));
    }
  });
}

module.exports = { schluessel, starteAzure, anfragen, fachanfrage, bericht, liesAzureAntwort, azureDrahtpaket, lageAbsatzHash };
