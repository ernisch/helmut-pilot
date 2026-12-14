"use strict";

const { VERSION, BEFUNDE, HTTP_ANTWORT_LIMIT, laufBefund, leseAntwort } = require("./betriebsmonitor");
const { betriebsstatus } = require("./scalable-pipeline");

const A = require("./briefing-ausgabebeleg");
const B = require("./briefing-speicher");
const F = require("./briefing-frische");
const L = require("./briefing-lauf");
const { sicherheitsHash } = require("./tagespaket-auslieferung");

const RESERVIERUNG_ANTWORT_LIMIT = 4096;
const NACHWEIS_ANTWORT_LIMIT = 4 * 1024 * 1024 - RESERVIERUNG_ANTWORT_LIMIT;
const HTTP_ANFRAGE_LIMIT = 4096;
const RPC_TIMEOUT_MS = 8500;
const RESERVIERUNG = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const zaehler = v => Number.isSafeInteger(v) && v >= 0;

function rpcTransport(env, fetch) {
  const basis = new URL(env.SUPABASE_URL);
  const key = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_KEY || env.SUPABASE_SECRET_KEY;
  if (basis.protocol !== "https:" || basis.href !== basis.origin + "/" || !key || key.length > 2048)
    throw new Error("monitor-speicher-ungueltig");
  const headers = { apikey: key, "Content-Type": "application/json", Accept: "application/json",
    "Accept-Encoding": "identity" };
  if (!key.startsWith("sb_secret_")) headers.Authorization = "Bearer " + key;
  return async (name, args, limit) => leseAntwort(await fetch(basis.origin + "/rest/v1/rpc/" + name, {
    method: "POST", redirect: "error", cache: "no-store", headers,
    body: JSON.stringify(args), signal: AbortSignal.timeout(RPC_TIMEOUT_MS)
  }), limit);
}

function morgenBefunde(m, jetztMs, env, profilLesestand, out) {
  if (!zaehler(m?.mandate) || m.mandate < 1 || m.mandate > 100) {
    out.add(BEFUNDE.mandatUnbekannt);
    return;
  }
  if (!zaehler(m.fehlt) || m.fehlt > m.mandate) throw new Error("monitor-zaehler-ungueltig");
  if (m.fehlt) {
    out.add(BEFUNDE.ausgabeFehlt);
    out.add(BEFUNDE.quellenUnbekannt);
  }
  if (m.vollstaendigerLauf !== true) out.add(BEFUNDE.paketTeilweise);
  const anzahl = m.mandate - m.fehlt;
  if (!Array.isArray(m.nachweise) || m.nachweise.length !== anzahl
      || new Set(m.nachweise.map(n => n?.mandat)).size !== anzahl) {
    out.add(BEFUNDE.ausgabeUnbekannt);
    out.add(BEFUNDE.quellenUnbekannt);
    return;
  }
  const tag = F.berlinTagKey(jetztMs);
  const { frist } = require("./quellen-tagesbetrieb").zeiten(jetztMs);
  const quellenschutz = sicherheitsHash(env);
  for (const n of m.nachweise) {
    try {
      const { paket, quittung, mandat, profil } = n;
      if (typeof mandat !== "string" || !mandat || !profil || n.zeitGebunden !== true)
        throw new Error("monitor-bindung-ungueltig");
      const rohprofil = require("./storage").fromMandateProfileRow({ id: mandat }, profil);
      const profile = profilLesestand(rohprofil);
      const { lauf, quelle } = L.tageslaufAusZeilen({ erfolg: quittung }, mandat, tag);
      const zeit = Date.parse(lauf?.erzeugtAm);
      if (quelle !== "erfolg" || lauf?.status !== L.STATUS_ERFOLG || lauf.vertragVersion !== F.VERTRAG_VERSION
          || lauf.tenantId !== mandat || lauf.berlinTag !== tag || !Number.isFinite(zeit)
          || F.berlinTagKey(zeit) !== tag || zeit > jetztMs || lauf.ausgabeBeleg?.version !== 2
          || F.berlinTagKey(paket?.generated_at) !== tag || !A.quittiert(lauf, paket))
        throw new Error("monitor-quittung-ungueltig");
      B.pruefeZeile(paket, { userId: mandat, day: tag, profile });
      const stand = paket.payload.quellenStand;
      if (stand?.briefingHash !== lauf.ausgabeBeleg.briefingHash || stand?.sicherheitsHash !== quellenschutz)
        throw new Error("monitor-quellenstand-ungueltig");
      if (zeit > frist) out.add(BEFUNDE.ausgabeSpaet);
      const v = paket.payload.briefing?.currentHelmutState?.versorgung;
      if (v?.version === 1 && v.zustand === "offen") out.add(BEFUNDE.quellenOffen);
      else if (v?.version !== 1 || v.zustand !== "kein-bekannter-rueckstand"
          || !zaehler(v.pflichtAbrufabdeckung?.geplant) || v.pflichtAbrufabdeckung.geplant === 0
          || v.pflichtAbrufabdeckung.geplant !== v.pflichtAbrufabdeckung.bestaetigt)
        out.add(BEFUNDE.quellenUnbekannt);
    } catch {
      out.add(BEFUNDE.ausgabeUnbekannt);
      out.add(BEFUNDE.quellenUnbekannt);
    }
  }
}

async function bewerte(snapshot, env, profilLesestand) {
  const jetztMs = Date.parse(snapshot.zeit);
  if (!Number.isFinite(jetztMs)) throw new Error("monitor-zeit-ungueltig");
  const out = new Set();
  const messung = snapshot.queue;
  const k = messung?.metrics;
  if (![k?.wartend, k?.laufend, k?.aktive_leases, k?.endgueltig_fehler, k?.erledigt_im_zeitraum,
    messung?.blockiert].every(zaehler)
    || ![k.aeltester_offener_s, k.max_mandatswartezeit_s, k.ueberfaellige_mandate_wartezeit]
      .every(v => typeof v === "number" && Number.isFinite(v) && v >= 0)) {
    out.add(BEFUNDE.queueUnbekannt);
  } else {
    const queue = await betriebsstatus({ env, deps: {
      now: () => jetztMs, metrics: async () => ({ verfuegbar: true, kennzahlen: k }),
      blockierte: async () => ({ verfuegbar: true, blockiert: messung.blockiert }),
      // Zustandsursachen dienen der Betreiberdiagnose. Es werden keine
      // einzelnen Auftragstexte für die Ampel übertragen.
      zurueckgestellte: async () => ({ verfuegbar: false })
    } });
    if (queue.motor?.aktiv !== true || !["gruen", "warnung", "kritisch"].includes(queue.zustand))
      out.add(BEFUNDE.queueUnbekannt);
    if (queue.zustand === "kritisch") out.add(BEFUNDE.queueKritisch);
    if (queue.kennzahlen?.abgelaufeneLeases > 0) out.add(BEFUNDE.lease);
    if (k.endgueltig_fehler > 0 || messung.blockiert > 0) out.add(BEFUNDE.terminal);
  }
  if (snapshot.analyseOffen === true) out.add(BEFUNDE.casOffen);
  else if (snapshot.analyseOffen !== false) out.add(BEFUNDE.casUnbekannt);
  const laeufe = snapshot.laeufe;
  for (const [prozess, manuell] of [["warteschlange-crawl", false], ["warteschlange-pipeline", true]]) {
    const befund = !manuell && laeufe?.[prozess]?.regulaer !== true
      ? BEFUNDE.laufUnbekannt : laufBefund(laeufe?.[prozess], jetztMs, manuell);
    if (befund) out.add(befund);
  }
  if (snapshot.serverfehler === true) out.add(BEFUNDE.serverFehler);
  else if (snapshot.serverfehler !== false) out.add(BEFUNDE.serverUnbekannt);
  morgenBefunde(snapshot.morgen, jetztMs, env, profilLesestand, out);
  return { version: VERSION, modus: "morgen", morgen: "geprueft", ok: !out.size, befunde: [...out].sort() };
}

async function lese({ env = process.env, fetch = globalThis.fetch, profilLesestand } = {}) {
  if (typeof profilLesestand !== "function") throw new Error("monitor-profilpruefung-fehlt");
  const authStore = env.HELMUT_SUPABASE_AUTH_STORE_ID || (env.HELMUT_SUPABASE_STORE_ID || "main") + "-auth";
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(authStore)) throw new Error("monitor-speicher-ungueltig");
  const rpc = rpcTransport(env, fetch);
  const reservierung = await rpc("helmut_morgenmonitor_reservieren", {}, RESERVIERUNG_ANTWORT_LIMIT);
  if (reservierung?.status === "tageslimit" || reservierung?.status === "periodenlimit")
    return { status: 429, body: { ok: false, grund: reservierung.status } };
  if (reservierung?.status !== "reserviert" || !RESERVIERUNG.test(reservierung.id || ""))
    return { status: 503, body: { ok: false, grund: "monitor-keine-freigabe" } };

  const snapshot = await rpc("helmut_morgenmonitor_lesen", { p_reservierung: reservierung.id, p_auth_store: authStore }, NACHWEIS_ANTWORT_LIMIT);
  if (snapshot?.status !== "ok") throw new Error("monitor-nicht-lesbar");
  return { status: 200, body: await bewerte(snapshot, env, profilLesestand) };
}

function anfrageBegrenzt(request) {
  const headBytes = request.rawHeaders.reduce((sum, value) => sum + Buffer.byteLength(value) + 2, 0);
  return Buffer.byteLength(request.url) + headBytes <= HTTP_ANFRAGE_LIMIT
    && !Object.hasOwn(request.headers, "transfer-encoding")
    && (!Object.hasOwn(request.headers, "content-length") || request.headers["content-length"] === "0");
}

function antwort(response, jsonHeaders, status, body) {
  let text = JSON.stringify(body);
  if (Buffer.byteLength(text) > HTTP_ANTWORT_LIMIT) {
    status = 503;
    text = '{"ok":false,"grund":"monitor-antwortlimit"}';
  }
  response.writeHead(status, jsonHeaders({
    Allow: "POST", "Content-Length": Buffer.byteLength(text), "Cache-Control": "no-store"
  }));
  return response.end(text);
}

module.exports = { lese, anfrageBegrenzt, antwort };
