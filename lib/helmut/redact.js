"use strict";

// Helmut — zentrale Redaction + Fehlerklassifikation (DSGVO / Secret-Hygiene).
// ============================================================================
// Ein Ort fuer zwei verbindliche Abnahmekriterien:
//   (#2/#9) systemErrors & Alarmkanaele duerfen NIE Secrets/Zugangsdaten oder
//           personenbezogene Kontaktdaten enthalten.
//   (P0-3)  Pipeline-Fehler werden zu einem INHALTSFREIEN Fehlertyp verdichtet —
//           der rohe Fehlertext (der URLs, Tokens, E-Mail, Volltext-Fragmente
//           enthalten koennte) wird NICHT gespeichert.
//
// Reines Modul (keine I/O, keine weiteren lib-Abhaengigkeiten) — voll testbar.

const { createHmac, randomBytes } = require("crypto");

// Namen von Umgebungsvariablen, deren WERTE niemals in Logs/Fehlern/Alarmen
// auftauchen duerfen. Wird zur Laufzeit gegen die tatsaechlichen Werte geprueft
// (falls ein Fehlertext versehentlich einen Secret-Wert einbettet).
const SECRET_ENV_NAMES = [
  "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SERVICE_KEY", "SUPABASE_SECRET_KEY",
  "SUPABASE_JWT_SECRET", "SUPABASE_ANON_KEY", "PILOT_SECRET", "HELMUT_PILOT_SECRET",
  "HELMUT_ADMIN_SECRET", "CRON_SECRET", "HELMUT_CRON_SECRET",
  "OPENAI_API_KEY", "AZURE_OPENAI_KEY", "DIP_API_KEY",
  "VAPID_PRIVATE_KEY", "CALLMEBOT_APIKEY", "HELMUT_MONITORING_WEBHOOK_URL",
  "HELMUT_RESEND_API_KEY",
  // Haertung 2026-09-01 (Audit §16.8b): der Azure-ENDPUNKT fehlte hier als
  // einziger Azure-Wert. HELMUT_MONITORING_WEBHOOK_URL steht seit jeher in
  // dieser Liste — eine URL gilt hier also grundsaetzlich als schuetzenswert,
  // der Azure-Endpunkt war die Ausnahme. Er nennt die Azure-Ressource des
  // Mandanten und gehoert weder in systemErrors noch in eine Admin-Anzeige.
  "AZURE_OPENAI_ENDPOINT"
];

// Der Endpunkt leckt in der Praxis meist NICHT als vollstaendige URL, sondern
// als blosser Hostname in einer Netzfehlermeldung ("getaddrinfo ENOTFOUND
// <ressource>.openai.azure.com"). Der Wertabgleich oben trifft das nicht.
// Deshalb zusaetzlich eine Musterregel ueber die Azure-KI-Hostfamilien — sie
// wirkt auch dann, wenn die Umgebung nicht lesbar ist oder der Hostname aus
// einer ganz anderen Quelle stammt.
const AZURE_KI_HOST = /\b[a-z0-9][a-z0-9-]*\.(?:openai\.azure\.com|services\.ai\.azure\.com|cognitiveservices\.azure\.com)\b/gi;

// Entfernt Secrets/Tokens/PII aus einem freien Text. Idempotent, fail-safe:
// gibt bei jedem Eingang einen String zurueck. Reihenfolge: erst konkrete
// Env-Secret-Werte (praezise), dann generische Muster.
function redactSensitive(input, env = process.env) {
  let text = input == null ? "" : String(input);

  // 1) Konkrete Secret-WERTE aus der Umgebung (praeziseste Redaction zuerst).
  try {
    for (const name of SECRET_ENV_NAMES) {
      const val = env && typeof env[name] === "string" ? env[name].trim() : "";
      if (val.length >= 6) {
        text = text.split(val).join("[secret-redacted]");
      }
    }
  } catch (_) { /* env unlesbar -> generische Muster reichen */ }

  // 1b) Azure-KI-Hostnamen (auch ohne Schema/Pfad) — siehe AZURE_KI_HOST.
  text = text.replace(AZURE_KI_HOST, "[azure-endpoint-redacted]");

  // 2) Generische Muster.
  text = text
    // JWTs (eyJ… .… .…)
    .replace(/eyJ[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+\.[A-Za-z0-9_\-]+/g, "[jwt-redacted]")
    // Telegram-Bot-Schluessel (<Ziffern>:<Zeichen>), auch innerhalb einer Adresse
    .replace(/\d{6,}:[A-Za-z0-9_\-]{30,}/g, "[telegram-redacted]")
    // Authorization: Bearer <token>
    .replace(/bearer\s+[A-Za-z0-9._\-]{8,}/gi, "Bearer [redacted]")
    // sk-/pk-/key=/token=/secret= <blob>
    .replace(/\b(sk|pk|api[_-]?key|key|token|secret|apikey)[-_]?\s*[=:]\s*[A-Za-z0-9._\-]{8,}/gi, "$1=[redacted]")
    .replace(/\bsk-[A-Za-z0-9]{16,}\b/g, "[key-redacted]")
    // E-Mail
    .replace(/[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}/g, "[email-redacted]")
    // Telefonnummern (konservativ: internationales +.. oder deutsches 0..-Format)
    .replace(/\+\d[\d\s\-()]{7,}\d/g, "[phone-redacted]")
    .replace(/\b0\d{2,4}[\s\-/]\d{4,}\b/g, "[phone-redacted]")
    // lange Hex-/Base64-Blobs (Keys/Hashes) — NACH den spezifischen Mustern
    .replace(/\b[A-Fa-f0-9]{32,}\b/g, "[hex-redacted]");

  return text;
}

// Klassifiziert einen rohen Pipeline-/Crawl-/KI-/DB-Fehler zu einem stabilen,
// INHALTSFREIEN Fehlertyp. Der rohe Text wird bewusst NICHT zurueckgegeben.
function classifyPipelineError(errorOrMessage) {
  const raw = errorOrMessage && errorOrMessage.message ? errorOrMessage.message : errorOrMessage;
  const m = String(raw || "").toLowerCase();
  if (!m) return "unknown";
  // KI / Provider
  if (m.includes("deploymentnotfound") || m.includes("azure") || m.includes("openai") || m.includes("gpt-")) return "llm-provider";
  if (m.includes("rate limit") || m.includes("429")) return "rate-limit";
  // Datenbank / Storage (starke, spezifische Signale ZUERST — vor der generischen
  // Schema-Heuristik, sonst faengt ein Domainname wie "example.invalid" faelschlich
  // die Schema-Klasse ab).
  if (m.includes("timed out") || m.includes("timeout") || m.includes("aborterror") || m.includes("aborted")) return "timeout";
  if (m.includes("supabase") || m.includes("postgrest") || m.includes("row-level") || m.includes("rls") || m.includes("constraint") || m.includes("duplicate key")) return "db";
  // Schema / Validierung (spezifische Formulierungen, NICHT das blosse Wort "valid").
  if (m.includes("schema") || m.includes("validation") || m.includes("failed validation") || m.includes("not valid") || m.includes("invalid json") || m.includes("invalid response")) return "schema-invalid";
  // Netz
  if (m.includes("enotfound") || m.includes("getaddrinfo") || m.includes("dns")) return "dns";
  if (m.includes("econnrefused") || m.includes("econnreset") || m.includes("socket") || m.includes("network")) return "connection";
  if (m.includes("certificate") || m.includes("tls") || m.includes("ssl")) return "tls";
  // Crawl
  if (m.includes("empty feed")) return "empty-feed";
  if (/\b5\d\d\b/.test(m)) return "http-5xx";
  if (/\b4\d\d\b/.test(m)) return "http-4xx";
  if (m.includes("parse")) return "parse";
  return "unknown";
}

// ── Technische Protokolle (console.*) ──────────────────────────────────────────
// Dort stehen weder Kunden- noch Vorgangskennungen und keine rohen Fehlertexte.
// Waechter: scripts/protokoll-ohne-kundenbezug-test.js.

// Fehler als feste Klasse, dazu nur HTTP-Status, symbolischer Code und Fehlerart.
// Beispiel: "db/http-503", "connection/ECONNRESET", "unknown/TypeError".
function protokollFehler(error) {
  try {
    const teile = [classifyPipelineError(error)];
    const text = String((error && error.message) || error || "");
    const status = Number((error && (error.statusCode || error.status))
      || (/(?:\bfailed \(|\bHTTP[ -])([1-5]\d\d)\b/i.exec(text) || [])[1]);
    if (Number.isInteger(status) && status >= 100 && status <= 599) teile.push(`http-${status}`);
    const code = error && error.code;
    if (typeof code === "string" && /^(?:[A-Z][A-Z0-9_]{2,49}|\d[0-9A-Z]{4})$/.test(code)) teile.push(code);
    const art = error && error.name;
    if (teile.length === 1 && typeof art === "string" && art !== "Error" && /^[A-Z][A-Za-z]{2,40}Error$/.test(art)) teile.push(art);
    return teile.join("/");
  } catch (_) {
    return "unknown";
  }
}

// Grundangaben sind meist feste Kennungen aus dem Code ("zeitbudget-zu-knapp",
// "vertrag-nicht-pruefbar:http-503") und bleiben lesbar. Alles andere, also jeder
// freie Text, wird zur Fehlerklasse. `kennung` ist das Mandat der Meldung: Ein
// Grund, der es enthaelt, wird ebenfalls verdichtet. Ohne `kennung` nur fuer Gruende
// aus eigenem Code verwenden, fuer fremde Fehler protokollFehler.
function protokollGrund(wert, kennung = null) {
  const text = String((wert && wert.message) || wert || "");
  if (!text) return "unbekannt";
  const fest = text.length <= 120 && !(kennung && text.includes(String(kennung)));
  if (fest && /^(?:(?:Azure |OpenAI )?HTTP [1-5]\d\d|[a-z][a-z0-9]*(?:[-_:|][a-z0-9]+)*)$/.test(text)) return text;
  const kopf = (/^([a-z][a-z0-9]*(?:-[a-z0-9]+)+):/.exec(text) || [])[1];
  const kopfFest = kopf && (kennung ? !kopf.includes(String(kennung)) : !text.startsWith(`${kopf}: `));
  return (kopfFest ? `${kopf}:` : "") + protokollFehler(wert);
}

// Laufbilanz fuers Protokoll: Zahlen, Ja/Nein und Datum bleiben, Gruende werden verdichtet.
function protokollBilanz(bilanz) {
  if (!bilanz || typeof bilanz !== "object") return bilanz;
  const gruende = {};
  for (const [grund, anzahl] of Object.entries(bilanz.gruende || {})) {
    const fest = protokollGrund(grund);
    gruende[fest] = (gruende[fest] || 0) + (Number(anzahl) || 0);
  }
  return {
    ...Object.fromEntries(Object.entries(bilanz).filter(([, wert]) => ["number", "boolean"].includes(typeof wert)
      || wert === null || /^\d{4}-\d{2}-\d{2}$/.test(wert))),
    ...Object.fromEntries(["grund", "reason", "abgebrochen"].filter((feld) => bilanz[feld])
      .map((feld) => [feld, protokollGrund(bilanz[feld])])),
    ...(bilanz.gruende ? { gruende } : {})
  };
}

// Mandat, Vorgang oder Ablageschluessel als kurze Kennung. Der Schluessel lebt nur
// im Speicher dieses Prozesses und wechselt taeglich: Zeilen eines Tages lassen sich
// zuordnen, die Kennung selbst laesst sich weder zurueckrechnen noch durchprobieren.
let protokollSchluessel = null;
function protokollKennung(kennung, jetztMs = Date.now()) {
  if (kennung == null || kennung === "") return "-";
  const tag = Math.floor(jetztMs / 86400000);
  if (!protokollSchluessel || protokollSchluessel.tag !== tag) protokollSchluessel = { tag, wert: randomBytes(32) };
  return "k-" + createHmac("sha256", protokollSchluessel.wert).update(String(kennung)).digest("hex").slice(0, 10);
}

// Mehrere Mandate in einer Zeile.
function protokollKennungen(kennungen) {
  return (kennungen || []).map((k) => protokollKennung(k)).join(",") || "-";
}

// Stabiler, inhaltsfreier Fingerabdruck fuer die Dedup identischer Fehler
// (gleicher Prozess + Fehlertyp + Quelle). KEINE Rohdaten im Fingerprint.
function pipelineErrorFingerprint(process, errorType, sourceId) {
  return [String(process || "pipeline"), String(errorType || "unknown"), String(sourceId || "")].join("|").slice(0, 160);
}

module.exports = {
  SECRET_ENV_NAMES,
  redactSensitive,
  classifyPipelineError,
  protokollFehler,
  protokollGrund,
  protokollBilanz,
  protokollKennung,
  protokollKennungen,
  pipelineErrorFingerprint
};
