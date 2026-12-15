"use strict";

// Helmut — ZENTRALER, FAIL-CLOSED KOMMUNIKATIONSRIEGEL (500er-Funktionstest).
// =============================================================================
// Vor diesem Modul gab es SECHS voneinander unabhängige Außenkanäle und KEINEN
// gemeinsamen Punkt, an dem eine ausgehende Nachricht hätte gestoppt werden
// können (Bestandsaufnahme 2026-09-01):
//
//   1. Mail                  lib/helmut/mail-transport.js  sendeMail
//   2. Einladung/Passwort    lib/helmut/invite-mail.js     sendAccessMail → sendeMail
//   3. Web-Push              lib/helmut/push.js            sendPushToPolitician → sendPush
//   4. WhatsApp (CallMeBot)  server.js                     sendCallMeBotMessage
//   5. Monitoring-Webhook    lib/helmut/monitoring-webhook.js deliverMonitoringWebhook
//   6. Job-/Weck-Transporte  lib/helmut/job-dispatch.js    erstelleTransport
//      6b. Lambda-Invoke     lib/helmut/lambda-verbraucher.js erstelleRelayAusloeser
//
// Dieses Modul ist der fehlende gemeinsame Punkt. Es ist REINE LOGIK: kein Netz,
// keine Datenbank, keine Uhr, keine Secrets; die Umgebung ist ein Parameter.
// `pruefe()` wirft nie — es antwortet immer mit einer vollständigen Entscheidung.
//
// ─── Warum das nicht an `.invalid` oder an fehlenden Umgebungsvariablen hängt ───
//
// Der Auftrag verlangt ausdrücklich, dass die Sicherheit NICHT allein von
// `.invalid`-Adressen oder gerade nicht gesetzten Umgebungsvariablen abhängt.
// Deshalb:
//
//   * Das TRAGENDE Merkmal ist die KENNUNGSFAMILIE des Mandats
//     (`test-kohorte-…`, `test-mdb-…`, `synth-mandat-…`, `stapel-…`). Sie steht
//     im Datensatz und überlebt jede Umkonfiguration. Ein synthetisches Profil
//     bleibt gesperrt, auch wenn ihm jemand eine echte E-Mail-Adresse einträgt.
//   * Die reservierte Maildomain ist ein ZWEITES, UNABHÄNGIGES Signal — ein
//     Zusatz, keine Voraussetzung. Ein Signal genügt zum Sperren.
//   * Die Sperre wirkt OHNE JEDE Umgebungsvariable. Sie ist nicht „an, weil kein
//     API-Schlüssel gesetzt ist"; sie ist an, weil der Empfänger synthetisch ist.
//     Ein später gesetzter Schlüssel hebt sie nicht auf.
//   * Die Prüfung läuft VOR jeder Transport-/Konfigurationsprüfung des Kanals.
//     Ein „nicht konfiguriert" darf niemals als Sicherheitsnachweis gelten.
//
// ─── Zwei Modi ───────────────────────────────────────────────────────────────
//
//   MODUS_KANAL (Standard, immer aktiv, ohne Konfiguration):
//     Gesperrt wird, was synthetisch ist oder gar nicht zuzuordnen ist. Realer
//     Betrieb läuft unverändert weiter — genau das ist heute die Lage.
//
//   MODUS_TESTFENSTER (scharf, `HELMUT_TESTLAUF_KOMMUNIKATION=gesperrt`):
//     Für das Fenster des 500er-Funktionstests. Gesperrt wird JEDER ausgehende
//     Nachrichtenweg — auch Betreiberkanäle (WhatsApp, Monitoring-Webhook) und
//     auch real zugeordnete Empfänger. Das ist die Betriebsstellung des Tests.
//     Einziger gesonderter Betriebsanschluss: eigenerSelbstweck-Kontext mit vier
//     ausdruecklichen Freigabeflags und erneut geprueftem eigenen HTTPS-Weckziel.
//     Diese Ausnahme gilt ausschliesslich fuer job-transport. Separat darf der Betreiber
//     echte Zugangsmails mit HELMUT_ZUGANGSMAILS_FREIGEGEBEN=1 freigeben; synthetische
//     und unbestimmbare Ziele sowie alle anderen Kanaele bleiben gesperrt.
//
// Beide Modi sind FAIL CLOSED: Wirft die Klassifizierung, ist der Kanal
// unbekannt oder liegt zu einem mandatsgebundenen Kanal ÜBERHAUPT KEINE
// zuordenbare Angabe vor (weder Kennung noch Empfänger noch Ziel), wird
// gesperrt — nie durchgelassen.
//
// ─── PRÄZISIERUNG 02.09. (adversarialer Review, bestätigter Befund) ──────────
// Hier stand vorher „ist der Empfänger nicht bestimmbar, wird gesperrt". Das
// war ZU GRÜN und ist zurückgenommen: gesperrt wird, wenn ALLE drei Angaben
// fehlen. Liegt eine Empfängeradresse vor, aber keine Mandatskennung, gilt der
// Vorgang als real und wird im Standardmodus durchgelassen.
//
// Das ist eine ABSICHTLICHE Grenze, keine Lücke — und sie kostet für den
// 500er-Funktionstest nichts:
//   * Für die Kohorte trägt die Kennungsfamilie (Test B1) und zusätzlich die
//     reservierte Maildomain. Alle vier `sendAccessMail`-Aufrufer und beide
//     Push-Aufrufer im Produktionscode reichen die Mandatskennung durch
//     (Vertragstest §H) — der strenge Pfad ist also der, der tatsächlich läuft.
//   * Am Testtag steht der Riegel ohnehin auf MODUS_TESTFENSTER und sperrt
//     JEDEN Kanal, auch reale Empfänger.
//   * Eine Verschärfung auf „keine Kennung ⇒ gesperrt" würde das Verhalten des
//     ECHTEN Mailwegs ändern (Einladungen an Betreiber-/Referentenkonten tragen
//     bauartbedingt keine Mandatskennung, `accounts.createUser` setzt
//     `politicianId` nur für die Rolle „abgeordneter"). Genau diese Art
//     Nebenwirkung hat schon einmal vier gepinnte Mailverträge gebrochen
//     (Beleg §14) — das Verhalten des realen Mailwegs zu ändern ist nicht
//     Aufgabe dieses Riegels.

const MODUS_KANAL = "kanal";
const MODUS_TESTFENSTER = "testfenster";

const SCHALTER = "HELMUT_TESTLAUF_KOMMUNIKATION";
const SCHALTER_WERT_GESPERRT = "gesperrt";

// Kanäle, die einem Mandat zugeordnet sind (Empfänger ist eine Person/ein Büro).
const KANAELE_MANDATSGEBUNDEN = Object.freeze([
  "mail",
  "einladung",
  "push"
]);
// Kanäle ohne Mandatsbezug: Ziel ist der Betreiber oder die eigene Infrastruktur.
const KANAELE_BETRIEBLICH = Object.freeze([
  "whatsapp",
  "monitoring-webhook",
  "job-transport",
  "lambda-invoke"
]);
const KANAELE = Object.freeze([...KANAELE_MANDATSGEBUNDEN, ...KANAELE_BETRIEBLICH]);

// Kennungsfamilien, die im Repository ausschließlich synthetisch vergeben werden.
// KEINE echten Mandatskennungen — hier steht bewusst kein einziger realer Slug
// (CLAUDE.md §4.2: kein Mandant wird hartkodiert).
//
// EINE KANONISCHE STELLE (Sprint 02.09.): dieselbe Liste wurde inzwischen auch
// von der Warteschlangen-Priorisierung und vom KI-Budget gebraucht. Zwei Kopien
// derselben Sicherheitsliste sind ein Fehler, der irgendwann auseinanderläuft
// (CLAUDE.md §7.7). Sie lebt deshalb jetzt in `lib/helmut/mandatsklasse.js`;
// hier steht nur noch der Bezug. Das VERHALTEN dieses Riegels ist unverändert —
// testgesichert durch den Gleichheitsvertrag in
// `scripts/kommunikationsriegel-test.js` und `scripts/mandatsklasse-test.js`.
const mandatsklasse = require("./mandatsklasse");
const SYNTHETISCHE_KENNUNGSFAMILIEN = mandatsklasse.KENNUNGSFAMILIEN_SYNTHETISCH;

// Namensräume, die per RFC 2606/6761 GARANTIERT nicht auflösen und damit
// strukturell nicht zustellbar sind. Genau diese Familie benutzt die Kohorte
// (`<id>@test-kohorte.invalid`).
//
// BEWUSST NICHT ENTHALTEN sind `.test`, `.example` und `example.com/.net/.org`:
// Sie sind zwar als Platzhalter reserviert, werden im Repository aber seit
// Langem als Adressen in den gepinnten Verträgen des ECHTEN Mailwegs verwendet
// (`mailpit-transport`, `resend-transport`, `reset-timing-seitenkanal`,
// `mail-vorlagen`). Sie hier aufzunehmen hieße, das Verhalten des realen
// Mailwegs zu ändern — das ist nicht Aufgabe dieses Riegels. Der Riegel für die
// synthetische Kohorte trägt ohnehin nicht auf diesem Signal: das tragende
// Merkmal ist die Kennungsfamilie (siehe oben), und der Test belegt, dass ein
// Kohortenprofil auch mit einer ECHTEN Adresse gesperrt bleibt.
const RESERVIERTE_MAIL_ENDUNGEN = Object.freeze([
  ".invalid",
  ".localhost"
]);
const RESERVIERTE_MAIL_DOMAENEN = Object.freeze([
  "invalid",
  "localhost"
]);

const BEFUND_SYNTHETISCH = "synthetisch";
const BEFUND_REAL = "real";
const BEFUND_BETRIEBLICH = "betrieblich";
const BEFUND_UNBESTIMMT = "unbestimmt";

const GRUND = Object.freeze({
  SYNTHETISCH: "synthetische-kohorte-gesperrt",
  UNBESTIMMT: "empfaenger-nicht-bestimmbar",
  TESTFENSTER: "testfenster-sperrt-alle-aussenkanaele",
  KANAL_UNBEKANNT: "kanal-unbekannt",
  PRUEFFEHLER: "prueffehler-fail-closed",
  ERLAUBT: "kein-sperrgrund"
});

function text(wert) {
  return typeof wert === "string" ? wert.trim() : "";
}

// Der scharfe Modus muss AUSDRÜCKLICH gesetzt sein. Das ist kein Sicherheitsloch:
// die mandatsbezogene Sperre unten wirkt ohne jede Umgebungsvariable. Der
// Schalter erweitert die Sperre auf Betreiberkanäle und reale Empfänger.
function modus(env = process.env) {
  try {
    return text(env && env[SCHALTER]).toLowerCase() === SCHALTER_WERT_GESPERRT
      ? MODUS_TESTFENSTER
      : MODUS_KANAL;
  } catch {
    // Eine unlesbare Umgebung darf nie die schwächere Stellung bedeuten.
    return MODUS_TESTFENSTER;
  }
}

// Ist die Mandats-/Kontokennung einer synthetischen Familie zuzuordnen?
// Bewusst eine ERLAUBNISLISTE des Synthetischen: alles andere gilt als real.
// Eine reale Kennung kann so nie versehentlich gesperrt werden, eine
// synthetische aber auch nie versehentlich durchgelassen.
function kennungIstSynthetisch(kennung) {
  return mandatsklasse.istSynthetischeKennung(kennung);
}

// Zweites, unabhängiges Signal: eine weltweit nicht zustellbare Adresse.
function mailIstSynthetisch(email) {
  const wert = text(email).toLowerCase();
  const at = wert.lastIndexOf("@");
  if (at <= 0 || at === wert.length - 1) return false;
  const domain = wert.slice(at + 1);
  if (RESERVIERTE_MAIL_DOMAENEN.includes(domain)) return true;
  return RESERVIERTE_MAIL_ENDUNGEN.some((endung) => domain.endsWith(endung));
}

// Drittes, unabhängiges Signal: ein Push-Endpunkt oder Webhook, der auf einen
// reservierten Namensraum zeigt (Testattrappen).
function zielIstSynthetisch(ziel) {
  const wert = text(ziel).toLowerCase();
  if (!wert) return false;
  let host = "";
  try {
    host = new URL(wert).hostname;
  } catch {
    return false;
  }
  if (!host) return false;
  if (RESERVIERTE_MAIL_DOMAENEN.includes(host)) return true;
  return RESERVIERTE_MAIL_ENDUNGEN.some((endung) => host.endsWith(endung));
}

// Alle Signale zusammenführen. Ein einziges synthetisches Signal genügt.
function klassifiziere({ kanal, kennung, empfaenger, ziel } = {}) {
  const signale = [];
  if (kennungIstSynthetisch(kennung)) signale.push("kennungsfamilie");
  if (mailIstSynthetisch(empfaenger)) signale.push("reservierte-maildomain");
  if (zielIstSynthetisch(ziel)) signale.push("reserviertes-ziel");
  if (signale.length) {
    return { befund: BEFUND_SYNTHETISCH, signale: Object.freeze(signale) };
  }
  if (KANAELE_BETRIEBLICH.includes(kanal)) {
    return { befund: BEFUND_BETRIEBLICH, signale: Object.freeze([]) };
  }
  // Mandatsgebundener Kanal ohne jede zuordenbare Angabe: nicht bestimmbar.
  // ALLE DREI müssen fehlen — siehe die Präzisierung im Kopf dieses Moduls.
  if (!text(kennung) && !text(empfaenger) && !text(ziel)) {
    return { befund: BEFUND_UNBESTIMMT, signale: Object.freeze([]) };
  }
  return { befund: BEFUND_REAL, signale: Object.freeze([]) };
}

// ── Weckziel-Vertrauensanker (Sicherheitskorrektur 2026-08-14) ────────────────────────────────
// CRON_SECRET darf NIE an eine beliebige konfigurierte Adresse gehen. Der Selbstweck ruft
// ausschließlich eine vertrauenswürdige Helmut-Deployment-Adresse: HTTPS, exakt der
// Verbraucher-Pfad, kein Userinfo, kein Query, kein Fragment, kein expliziter Port — und der
// Host muss einem von der PLATTFORM gesetzten Deployment-Host entsprechen
// (VERCEL_PROJECT_PRODUCTION_URL / VERCEL_URL / VERCEL_BRANCH_URL sind reservierte
// System-Variablen, die Vercel selbst setzt; sie sind kein freier Operator-Text). Ohne
// Vertrauensanker — z. B. lokal — ist der Transport geschlossen nicht verfügbar; das Secret
// verlässt den Prozess dann in keinem Fall.
const WECK_PFAD = "/api/cron/worker-weck";

function vertrauenswuerdigeWeckHosts(env = process.env) {
  const hosts = new Set();
  for (const name of ["VERCEL_PROJECT_PRODUCTION_URL", "VERCEL_URL", "VERCEL_BRANCH_URL"]) {
    const wert = String((env && env[name]) || "").trim();
    if (!wert) continue;
    try {
      // Plattformwerte sind nackte Hosts. Alles, was nach dem
      // Parsen mehr trägt als einen Hostnamen, wird nie in den Vertrauensanker übernommen.
      const u = new URL(`https://${wert}`);
      if (u.username || u.password || u.port || u.search || u.hash || u.pathname !== "/") continue;
      hosts.add(u.hostname);
    } catch (_) { /* unbrauchbarer Wert wird nie vertraut */ }
  }
  return hosts;
}

// Liefert { ok:true, url:<kanonische URL> } oder { ok:false, grund } — fail closed.
// Es wird IMMER die hier kanonisch neu gebaute URL versendet, nie der Rohwert.
function pruefeWeckZiel(rohUrl, env = process.env) {
  const roh = String(rohUrl || "").trim();
  if (!roh) return { ok: false, grund: "weckziel-fehlt (HELMUT_WORKER_WAKE_URL)" };
  let ziel;
  try {
    ziel = new URL(roh);
  } catch (_) {
    return { ok: false, grund: "weckziel-keine-url" };
  }
  if (ziel.protocol !== "https:") return { ok: false, grund: "weckziel-nicht-https" };
  if (/(^|\.)vercel\.app\.?$/.test(ziel.hostname)) return { ok: false, grund: "weckziel-altes-hosting" };
  if (ziel.username || ziel.password) return { ok: false, grund: "weckziel-zugangsdaten-in-url" };
  if (ziel.port) return { ok: false, grund: "weckziel-expliziter-port" };
  if (ziel.search) return { ok: false, grund: "weckziel-queryparameter" };
  if (ziel.hash) return { ok: false, grund: "weckziel-fragment" };
  // Strikter Pfadvergleich NACH URL-Normalisierung: Traversal ("/../"), Backslashes und
  // Groß-/Kleinschreibung fallen hier durch; Prozent-Codierungen bleiben erhalten und
  // scheitern am Gleichheitsvergleich.
  if (ziel.pathname !== WECK_PFAD) return { ok: false, grund: "weckziel-falscher-pfad" };
  const hosts = vertrauenswuerdigeWeckHosts(env);
  if (hosts.size === 0) {
    return { ok: false, grund: "weckziel-kein-vertrauensanker (VERCEL_PROJECT_PRODUCTION_URL/VERCEL_URL/VERCEL_BRANCH_URL fehlen)" };
  }
  if (!hosts.has(ziel.hostname)) return { ok: false, grund: "weckziel-fremder-host" };
  return { ok: true, url: `https://${ziel.hostname}${WECK_PFAD}` };
}

// DIE eine Entscheidung. Wirft nie; antwortet immer vollständig.
function pruefe(vorgang = {}, env = process.env, kontext = {}) {
  let kanal = "";
  try {
    kanal = text(vorgang && vorgang.kanal).toLowerCase();
  } catch {
    return entscheidung({ erlaubt: false, grund: GRUND.PRUEFFEHLER, kanal: "", modus: MODUS_TESTFENSTER });
  }
  const betriebsmodus = modus(env);
  if (!KANAELE.includes(kanal)) {
    // Ein unbekannter Kanal ist ein neuer Außenweg, der diesen Riegel noch nicht
    // kennt. Er wird gesperrt, nicht durchgelassen.
    return entscheidung({ erlaubt: false, grund: GRUND.KANAL_UNBEKANNT, kanal, modus: betriebsmodus });
  }
  let klassifikation;
  try {
    klassifikation = klassifiziere({
      kanal,
      kennung: vorgang.kennung,
      empfaenger: vorgang.empfaenger,
      ziel: vorgang.ziel
    });
  } catch {
    return entscheidung({ erlaubt: false, grund: GRUND.PRUEFFEHLER, kanal, modus: betriebsmodus });
  }
  const { befund, signale } = klassifikation;

  if (befund === BEFUND_SYNTHETISCH) {
    return entscheidung({ erlaubt: false, grund: GRUND.SYNTHETISCH, kanal, modus: betriebsmodus, befund, signale });
  }
  if (befund === BEFUND_UNBESTIMMT) {
    return entscheidung({ erlaubt: false, grund: GRUND.UNBESTIMMT, kanal, modus: betriebsmodus, befund, signale });
  }
  if (betriebsmodus === MODUS_TESTFENSTER) {
    // Betreiberfreigabe12.11.2026: Zugangsmails fuer echte Konten getrennt vom
    // pausierten Briefingbetrieb aktivieren. Die Familien-/Empfaengerpruefung
    // oben bleibt vorrangig: synthetische und unbestimmbare Ziele bleiben gesperrt.
    // Nur der serverseitige Kanal "einladung", kein allgemeiner Mail-/Jobkanal.
    // Ausschliesslich der ausdruecklich konfigurierte eigene Worker-Weckweg.
    // Der Aufruferkontext allein ist keine Erlaubnis: dieselben vier Flags UND
    // der vorhandene HTTPS-/Plattformhost-Vertrag werden hier erneut geprueft.
    // Keine Umkonfiguration des Riegels fuer Mail, Push, Lambda oder Fremdtransport.
    try {
      if (env.HELMUT_ZUGANGSMAILS_FREIGEGEBEN === "1" && kanal === "einladung" && befund === BEFUND_REAL) {
        return entscheidung({ erlaubt: true, grund: "zugangsmail-ausdruecklich-freigegeben",
          kanal, modus: betriebsmodus, befund, signale });
      }
      if (kontext?.eigenerSelbstweck === true && kanal === "job-transport"
        && [["HELMUT_SCALABLE_PIPELINE", "on"], ["HELMUT_JOB_DISPATCH_MODE", "queue"],
          ["HELMUT_JOB_TRANSPORT", "selbstweck"], ["HELMUT_SELBSTWECK_ERLAUBT", "on"]]
          .every(([key, value]) => text(env[key]).toLowerCase() === value)
        && pruefeWeckZiel(env.HELMUT_WORKER_WAKE_URL, env).ok === true) {
        return entscheidung({ erlaubt: true, grund: "eigener-selbstweck-ausdruecklich-freigegeben",
          kanal, modus: betriebsmodus, befund, signale });
      }
    } catch { /* Die Ausnahme bleibt bei jedem ungeprueften Zustand geschlossen. */ }
    return entscheidung({ erlaubt: false, grund: GRUND.TESTFENSTER, kanal, modus: betriebsmodus, befund, signale });
  }
  return entscheidung({ erlaubt: true, grund: GRUND.ERLAUBT, kanal, modus: betriebsmodus, befund, signale });
}

function entscheidung({ erlaubt, grund, kanal, modus: betriebsmodus, befund = BEFUND_UNBESTIMMT, signale = Object.freeze([]) }) {
  return Object.freeze({
    erlaubt: erlaubt === true,
    grund,
    kanal,
    modus: betriebsmodus,
    befund,
    signale,
    meldung: erlaubt === true
      ? `Kommunikationsriegel: ${kanal} freigegeben (${befund}, Modus ${betriebsmodus}).`
      : `Kommunikationsriegel: ${kanal || "unbekannter Kanal"} GESPERRT — ${grund} (Modus ${betriebsmodus}).`
  });
}

// Bequeme Klammer für einen Aufrufer: führt `versand` NUR aus, wenn erlaubt.
// Der gesperrte Fall gibt eine ehrliche Absage zurück und berührt kein Netz.
async function bewache(vorgang, versand, env = process.env) {
  const befund = pruefe(vorgang, env);
  if (!befund.erlaubt) {
    return { gesendet: false, gesperrt: true, riegel: befund, reason: befund.grund };
  }
  return versand();
}

module.exports = {
  WECK_PFAD,
  vertrauenswuerdigeWeckHosts,
  pruefeWeckZiel,
  MODUS_KANAL,
  MODUS_TESTFENSTER,
  SCHALTER,
  SCHALTER_WERT_GESPERRT,
  KANAELE,
  KANAELE_MANDATSGEBUNDEN,
  KANAELE_BETRIEBLICH,
  SYNTHETISCHE_KENNUNGSFAMILIEN,
  RESERVIERTE_MAIL_ENDUNGEN,
  RESERVIERTE_MAIL_DOMAENEN,
  BEFUND_SYNTHETISCH,
  BEFUND_REAL,
  BEFUND_BETRIEBLICH,
  BEFUND_UNBESTIMMT,
  GRUND,
  modus,
  kennungIstSynthetisch,
  mailIstSynthetisch,
  zielIstSynthetisch,
  klassifiziere,
  pruefe,
  bewache
};
