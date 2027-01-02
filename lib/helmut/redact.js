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
const path = require("path");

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

// Alle fuenf Funktionen geben bei jeder Eingabe etwas zurueck: Eine Protokollzeile darf
// den Lauf, den sie beschreibt, nie abbrechen.

const PROTOKOLL_CODE = /^(?:[A-Z][A-Z0-9_]{2,39}|\d[0-9A-Z]{4})$/;
// Code aus der Antwort der Datenbank: PostgreSQL (42703, 23505, P0001) oder PostgREST (PGRST204).
const DATENBANKCODE = /\bfailed \(\d{3}\): ?\{(?:[^{}]*,)?\s*"code"\s*:\s*"(\d{2}[0-9A-Z]{3}|(?:P0|XX|HV|F0)[0-9A-Z]{3}|PGRST\d{1,4})"/;
const PROJEKT = path.resolve(__dirname, "..", "..") + path.sep;

// Erste eigene Codestelle als "datei.js:zeile". Nur Dateien, die dieser Prozess geladen
// hat: Ein Fehlertext kann damit keine erfundene Stelle ins Protokoll bringen.
function codestelle(error) {
  const stapel = error && typeof error === "object" ? error.stack : null;
  if (typeof stapel !== "string") return null;
  for (const [, datei, zeile] of stapel.matchAll(/^\s+at (?:.*\()?(\/[^()]*?\.js):(\d{1,6}):\d{1,6}\)?$/gm)) {
    if (datei.startsWith(PROJEKT) && !datei.includes("/node_modules/") && Object.hasOwn(require.cache, datei)) {
      return `${path.basename(datei)}:${zeile}`;
    }
  }
  return null;
}

// Fehler als feste Klasse, dazu nur HTTP-Status, symbolische Codes, Fehlerart und Codestelle.
// Beispiel: "db/http-400/42703/storage-transport.js:158", "unknown/TypeError/server.js:5203".
function protokollFehler(error) {
  try {
    const teile = [classifyPipelineError(error)];
    const text = String((error && error.message) || error || "");
    const status = Number((error && (error.statusCode || error.status))
      || (/(?:\bfailed \(|\bHTTP[ -])([1-5]\d\d)\b/i.exec(text) || [])[1]);
    if (Number.isInteger(status) && status >= 100 && status <= 599) teile.push(`http-${status}`);
    for (const code of [(DATENBANKCODE.exec(text) || [])[1], error && error.code, error && error.cause && error.cause.code]) {
      if (typeof code === "string" && PROTOKOLL_CODE.test(code) && !teile.includes(code)) teile.push(code);
    }
    const art = error && error.name;
    if (teile.length === 1 && typeof art === "string" && art !== "Error" && /^[A-Z][A-Za-z]{2,40}Error$/.test(art)) teile.push(art);
    const stelle = codestelle(error);
    if (stelle) teile.push(stelle);
    return teile.join("/");
  } catch (_) {
    return "unknown";
  }
}

// Feste Gruende aus dem Code ("zeitbudget-zu-knapp") haben dieselbe Form wie eine
// Mandatskennung aus einem Namen. Lesbar bleibt deshalb nur, was mindestens eines dieser
// Woerter enthaelt (am Ende stehen ganze Gruende). Der Waechter zaehlt alle Gruende im Code auf und meldet, wenn einer
// kein solches Wort hat: dann hier eines ergaenzen, aber keinen Namen und keinen Ort.
const GRUNDWOERTER = new Set(`
  abbruch abgelaufen abgelehnt abgeschaltet abgeschlossen abgewehrt aborted abruf abrufweg abschluss absent abweichend
  aenderung aktualisierung aktuell allgemeine already altreste amtlich amtliche anbietergrenze angeforderter antrieb
  antwort arbeitsfenster arbeitsgrenze arbeitslimit artikel artikelabschnitt artikelkontext artikelweise auftrag
  auftragsergebnis auftragsvorschau ausdruecklich ausgeschaltet ausgeschlossen ausschuss ausschussbezug ausserhalb
  aussortiert automatik batch batchgrenze belegt beobachteter bereits bestaetigt bestand bestandslesefehler
  betreiberfreigabe betroffen beweisgewicht bezahlschranke bindung blockiert body briefing budget build bundestag
  collision complete datenluecke datumskonflikt deaktiviert defekt dip disabled documents dokument dokumentnummer
  duplicate duplikat eigenbezug eigenstaendiger eingabe einmaltest einreihung einzelbetrieb email endpunkte
  endquittung erfassung erforderlich ergaenzung ergebnis erneut erreicht error erschoepft erstermittlung existing
  exists expired fachoriginale fachthemen faelligkeitsabgleich failed fairness falsche fehler fehlgeschlagen fehlt
  fenster fensterkonflikt fetch fields fixture formulierungspruefung freigabe frischevertrag frist gdelt geaendert
  gebunden gekappt genannt geschuetzt gespeichert gespeicherter gesperrt geteilte gleiche gleichstark gleichzeitiger
  govdata groesse grundlinie hintergrund hinterlegter hoeherwertige homepage http inkonsistent input invalid
  jahreskonflikt jobs kandidat katalogwechsel kein keine kennung klasse klassengrenzen knowledge konfiguration
  konsolidiert kopierlink kostenplan kuratierte lage landesfakten laufzeit leer leseantwort lesecode lesedaten
  lesefehler lesefenster lesepoolgrenze loeschmarke lokal malformed mandanten mandat mandatsbezug mandatsgebundene
  mandatsphase matching medienservice mehrdeutig mehrdeutige mehrdeutiger mehrfachtreffer metrikantwort minimal
  missing model modellfehler modellwechsel modus morgenpaket morgenpflicht morgenquittung nachlauf nachtfenster
  narrativ nicht not nullvektor nur off offen ok operator operatorabschluss operatorreadback original originaljson
  originaltext orphan package paket pardok parken parldok partition path payload pdf pending persistenzfehler
  pflichtquelle planungsrest praemissenreferenzen praezise production profil profile profilnachlauf protected pruefung
  publication quellenabschluss quellenantwort quellenbedarf quellenfassung quellenkonflikt quellenkontext quellenlauf
  quellenrechte quellenstand quellentabellen rauschen reaktivierung redaktionell redaktionsschluss redirect referenced
  regionsbezug relational release reservation reserviert reset response restzeit result retention rezeptwechsel rows
  saved schreibfehler schutz scope seeded shadow signature skipped slotlaufzeit sonstige speicher speicherdruck
  speicherfehler speicherpfad sperre sqs startfenster steuerung stopsignal stundenfenster tage testquelle text
  textauszuege timeout titelgegenstaende topic transport uebernommen umgebung unavailable unbekannt unbekannter
  unbelegt unbestaetigt unbestimmt unbound unbrauchbar understanding uneindeutig unerwartet unerwartete unexpected
  ungeklaert ungueltig ungueltige ungueltiger unklar unknown unlesbar unpolitische unveraendert unvollstaendig
  unwirksam unzulaessig veraendert veraltet verbleibende verloren verschoben version verstehen vertagt vertrag
  verwendet volltext volltextschutz vorgabe vorgaenge vorgang vorgangsbezug vormerkung warteschlange wartet weckziel
  weiterleitung widersprechende widerspruch wiederholung wirkungslos wirtschaftsdienst writer zaehlerwiderspruch
  zeitbudget zeitgrenze zeitkonflikt zeitstempel zielmenge zugelassen zugleich zurueckgehalten zurueckgestellt
  zusammengefuehrt
  always_on auto-aus bild-asset default-aus dev_only flag-aus flags-aus institution-ebene max-zeilen no-id no-io
  only-get seiten-deckel titel-only v3-store zeitpunkt-in-zukunft zu-alt zu-kurz
`.trim().split(/\s+/));

// Jeder Abschnitt zwischen ":" und "|" muss fuer sich eine Zahl oder ein fester Grund sein.
function festerGrund(text) {
  return text.length <= 120 && text.split(/[:|]/).every((teil) => /^\d{1,9}$/.test(teil)
    || (/^[a-z][a-z0-9]*(?:[-_][a-z0-9]+)*$/.test(teil) && [teil, ...teil.split(/[-_]/)].some((wort) => GRUNDWOERTER.has(wort))));
}

// Feste Gruende bleiben lesbar. Alles andere, also freier Text und jede Kennung, wird zur
// Fehlerklasse. `kennung` ist das Mandat der Meldung: Ein Grund, der es enthaelt, wird
// auch dann verdichtet, wenn er sonst wie ein fester Grund aussieht.
function protokollGrund(wert, kennung = null) {
  try {
    const text = String((wert && wert.message) || wert || "");
    if (!text) return "unbekannt";
    const mandat = kennung == null ? "" : String(kennung);
    const fest = (t) => festerGrund(t) && !(mandat && t.includes(mandat));
    if (/^(?:(?:Azure |OpenAI )?HTTP [1-5]\d\d)$/.test(text) || fest(text)) return text;
    const kopf = text.slice(0, Math.max(0, text.indexOf(":")));
    if (!fest(kopf)) return protokollFehler(wert);
    const rest = text.slice(kopf.length + 1).trim();
    return `${kopf}:${fest(rest) ? rest : protokollFehler(wert)}`;
  } catch (_) {
    return "unknown";
  }
}

// Laufbilanz fuers Protokoll: Zahlen, Ja/Nein und Datum bleiben, Gruende werden verdichtet.
function protokollBilanz(bilanz) {
  if (bilanz == null || typeof bilanz === "number" || typeof bilanz === "boolean") return bilanz;
  try {
    if (typeof bilanz !== "object") return { bilanz: "unlesbar" };
    const ergebnis = {};
    for (const [feld, wert] of Object.entries(bilanz)) {
      if (!/^[A-Za-z]\w*$/.test(feld)) continue;
      if (["grund", "reason", "abgebrochen"].includes(feld) && wert && wert !== true) ergebnis[feld] = protokollGrund(wert);
      else if (feld === "gruende" && wert && typeof wert === "object") {
        ergebnis.gruende = {};
        for (const [grund, anzahl] of Object.entries(wert)) {
          const fest = protokollGrund(grund);
          ergebnis.gruende[fest] = (ergebnis.gruende[fest] || 0) + (typeof anzahl === "number" ? anzahl : 0);
        }
      } else if (wert === null || ["number", "boolean"].includes(typeof wert)
        || (typeof wert === "string" && /^\d{4}-\d{2}-\d{2}$/.test(wert))) ergebnis[feld] = wert;
    }
    return ergebnis;
  } catch (_) {
    return { bilanz: "unlesbar" };
  }
}

// Mandat, Vorgang oder Ablageschluessel als kurze Kennung. Der Schluessel lebt nur
// im Speicher dieses Prozesses und wechselt taeglich: Zeilen eines Tages lassen sich
// zuordnen, die Kennung selbst laesst sich weder zurueckrechnen noch durchprobieren.
let protokollSchluessel = null;
function protokollKennung(kennung, jetztMs = Date.now()) {
  if (kennung == null || kennung === "") return "-";
  try {
    const tag = Math.floor(jetztMs / 86400000);
    if (!protokollSchluessel || !Object.is(protokollSchluessel.tag, tag)) protokollSchluessel = { tag, wert: randomBytes(32) };
    return "k-" + createHmac("sha256", protokollSchluessel.wert).update(String(kennung)).digest("hex").slice(0, 10);
  } catch (_) {
    return "k-unlesbar";
  }
}

// Mehrere Mandate in einer Zeile.
function protokollKennungen(kennungen) {
  try {
    return Array.isArray(kennungen) ? kennungen.map((k) => protokollKennung(k)).join(",") || "-" : "-";
  } catch (_) {
    return "k-unlesbar";
  }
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
