"use strict";

// Führt die ausgewählten aktiven Offline-Suiten des Repos nacheinander aus.
// Mengenläufe nach der Betreiberentscheidung in #1266 bleiben historische Belege.
//
// Hintergrund (Audit 2026-07): 15 von 76 Testdateien waren in keinem npm-Script
// verdrahtet und "alle Tests grün" war manuell praktisch nicht herstellbar.
// Dieser Runner ist die kanonische Ausfuehrung fuer Offline-Pruefungen.
// Das CI-Gate waehlt risikobasiert zwischen Schnellkern, Bereich und grosser
// Standardmenge; die grosse Standardmenge laeuft nicht mehr bei jedem PR.
//
// Aufruf:  node scripts/run-offline-tests.js [--list] [--only <substring>] [--extended]
// Exit-Code 0 nur, wenn jede Suite mit Exit-Code 0 endet.
//
// SCHNELLKERN vs. STANDARD vs. BEREICH vs. ERWEITERT:
//   Schnellkern = kleine universelle Schutzmenge fuer normale Codeaenderungen.
//   Standard  = grosse konservative Kernmenge fuer kritische, zentrale oder unklare
//               Aenderungen. Sie fuehrt AUSSCHLIESSLICH die explizite Menge STANDARD aus.
//   Bereich   = fachliche Regression der im PR tatsaechlich geaenderten
//               Bereiche. Auswahl ueber `--aendert "<datei1 datei2 ..."` (oder `--bereich
//               <name,...>`) anhand der kanonischen Zuordnung in scripts/bereichsauswahl.js.
//               `--nur-bereich` fuehrt NUR die Bereichs-Suiten aus (ohne Standard, fuer einen
//               eigenen CI-Schritt). Fuer eine Aenderung gilt: Vereinigung aller betroffenen
//               Bereiche, ohne Doppellaeufe mit dem Standard.
//   Erweitert = die VOLLSTAENDIGE Offline-Regression (alle sammelbaren Suiten). Aufruf
//               ueber `--extended` bzw. `npm run test:offline:extended`. Laeuft NICHT
//               automatisch im PR.
// Eine neue Testdatei wird NICHT automatisch Teil von Schnellkern oder Standard: sie muss
// bewusst in FAST_CORE bzw. STANDARD eingetragen werden, sonst laeuft sie nur ueber Bereich
// oder den erweiterten Lauf. Fuer die Bereichsauswahl
// entscheidet der DATEINAME (siehe scripts/bereichsauswahl.js). Bereichsspezifisch
// ausfuehren: `--extended --only <substring>` (z. B. `--extended --only briefing`).
//
// NETZ-GUARD (Audit-Folgebranch 2026-07): collectSuites() sammelt JEDE künftige
// *-test.js automatisch ein — der Schutz vor Netz-/Production-Zugriff bestand
// nur aus der manuell gepflegten DENYLIST oben (HELMUT_OFFLINE_TEST=1 wurde von
// keinem Modul konsumiert). Deshalb erzwingt der Runner Offline jetzt TECHNISCH:
// jede Suite läuft mit NO_NETWORK_TESTS=1 und `--require` DIESER Datei als
// Preload; der Preload patcht http/https.request/.get und global.fetch und
// BLOCKT Verbindungen zu Nicht-Localhost-Hosts mit einer klaren Fehlermeldung
// (Hard-Fail — alle bestehenden Suiten bleiben damit grün, empirisch geprüft).
// Grenzen: rohe net/tls-Sockets und Kindprozesse der Suiten werden nicht
// abgefangen; der Guard ist ein Sicherheitsnetz gegen vergessene
// DENYLIST-Einträge, kein vollständiger Egress-Filter.

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

// ── Netz-Guard (Preload-Modus) ───────────────────────────────────────────────
// Diese Datei dient doppelt: als Runner (require.main === module) und — via
// `node --require scripts/run-offline-tests.js <suite>` — als Offline-Guard im
// Testprozess. So braucht der Zwang keine zweite Datei und gilt automatisch
// für jede eingesammelte Suite.
const NET_GUARD_LOCAL_HOSTS = /^(localhost|127(?:\.\d{1,3}){3}|\[?::1\]?|0\.0\.0\.0)$/i;
const NET_GUARD_MARKER = "[NETZ-GUARD]";

function netGuardHostOf(firstArg) {
  try {
    if (typeof firstArg === "string") return new URL(firstArg).hostname;
    if (firstArg instanceof URL) return firstArg.hostname;
    if (firstArg && typeof firstArg === "object") {
      // http.request(options): host darf "host:port" enthalten, hostname nicht.
      const raw = firstArg.hostname || firstArg.host || "localhost";
      return String(raw).replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
    }
  } catch { /* nicht parsebar -> nicht blocken (kein False-Positive) */ }
  return null;
}

function installNetGuard() {
  const suite = path.basename(process.argv[1] || "unbekannter-prozess");
  const deny = (host, via) => {
    const msg = `${NET_GUARD_MARKER} ${suite}: Nicht-Localhost-Verbindung blockiert (${via} -> ${host}). ` +
      "Offline-Suiten dürfen kein externes Netz nutzen — Suite in die DENYLIST von scripts/run-offline-tests.js " +
      "aufnehmen, falls sie bewusst Netz braucht (dann läuft sie NICHT im CI-Gate).";
    // Marker auch auf stderr, damit der Runner Versuche selbst dann meldet,
    // wenn eine Suite den Fehler fängt und trotzdem grün endet.
    process.stderr.write(msg + "\n");
    return new Error(msg);
  };
  for (const modName of ["http", "https"]) {
    const mod = require(modName);
    for (const fn of ["request", "get"]) {
      const orig = mod[fn];
      mod[fn] = function (...args) {
        const host = netGuardHostOf(args[0]);
        if (host && !NET_GUARD_LOCAL_HOSTS.test(host)) throw deny(host, `${modName}.${fn}`);
        return orig.apply(this, args);
      };
    }
  }
  if (typeof globalThis.fetch === "function") {
    const origFetch = globalThis.fetch;
    globalThis.fetch = function (input, init) {
      let host = null;
      try {
        const raw = (input && typeof input === "object" && !(input instanceof URL) && input.url) ? input.url : input;
        host = new URL(String(raw), "http://localhost").hostname;
      } catch { host = null; }
      if (host && !NET_GUARD_LOCAL_HOSTS.test(host)) return Promise.reject(deny(host, "fetch"));
      return origFetch.call(this, input, init);
    };
  }
}

// Suiten, die die VERWEIGERUNGSLOGIK der Werkzeuge pruefen und dafuer absichtlich eine
// Production-aussehende Umgebung aufbauen. Fuer sie wird die UMGEBUNGSPRUEFUNG des lokalen
// Schutzes uebersprungen — die LAUFZEITSPERRE gegen nicht-lokale Verbindungen bleibt aktiv.
// Ohne diese Liste wuerde der Schutz genau die Nachweise zerstoeren, die dieselbe Gefahr
// abdecken (belegt am 2026-08-08: alle drei brachen mit Exit 3 ab, bevor das Werkzeug seine
// eigene Verweigerung mit Exit 2 zeigen konnte).
// Die Liste ist AUSDRUECKLICH und kurz zu halten. Jeder Eintrag ist eine Zusage, dass die
// Suite keine echte Verbindung aufbaut.
const WERKZEUG_VERWEIGERUNG = new Set([
  "restore-drill-test.js",          // prueft: Restore lehnt Production als Ziel ab
  "backup-export-test.js",          // prueft: Export laeuft nur gegen die vorgesehene Quelle
  "understanding-recovery-test.js"  // prueft: Recovery-Pfad verweigert ohne klare Umgebung
]);

// Suiten, die NICHT offline lauffähig sind (Netz, Production-URL, Live-LLM, echte DB)
// oder die keine Tests, sondern Werkzeuge/Backfills sind.
const DENYLIST = new Set([
  "artikel-warteschlange-datenbank-test.js", // Pflicht im produktionsnahen Morgen mit isolierter PostgreSQL und PostgREST
  "quellenrechte-sperre-datenbank-test.js", // eigener fail-closed PostgreSQL-Schritt im Required-Check (HELMUT_REQUIRE_PG=1; Migration, Abbruch, Rückweg)
  "ko-quellenfassungen-datenbank-test.js", // eigener Pflichtschritt PG17/PostgREST; keine positive Abnahme ohne native Umgebung
  "speicherentlastung-datenbank-test.js", // echte PostgreSQL- und PostgREST-Prüfung im Datenbankschritt
  "verarbeitungskern-claim-datenbank-test.js", // nur expliziter netzloser PG17-Kernschritt mit eigenem Testcontainer
  "starttor-native-reader-datenbank-test.js", // eigener Pflichtschritt: echter netzloser PG17.6, kein Offline-Scheinbeleg
  "end500-unabhaengig-datenbank-test.js", // eigener CI-Schritt: echter netzloser PG17/pg_cron, kein Offline-Skip
  "synthetik-500-eu-time-datenbank-test.js", // eigener Pflichtschritt: netzloser PG17, reale EU-Zeitmigration und Rueckweg
  "synthetik-500-eu-daybook-init-datenbank-test.js", // eigener Pflichtschritt: atomare Tagesbuchanlage, echter netzloser PG17
  "synthetik-500-eu-daybook-rollforward-datenbank-test.js", // eigener Pflichtschritt: enger Folgetag, echte native Rechte/Locks in PG17
  "synthetik-500-native-d-new-datenbank-test.js", // eigener Pflichtschritt: netzloser PG17-Container, kein Offline-Scheinbeleg
  "synthetik-500-runtime-datenbank-test.js", // eigener Pflichtschritt: echtes Importjournal bis 500->0, kein Offline-Skip
  "realkohorte-500-runtime-datenbank-test.js", // eigener Pflichtschritt: isolierte PostgreSQL17, kein stiller Offline-Skip
  "realkohorte-500-endweg-datenbank-test.js", // eigener Pflichtschritt: echte isolierte PostgreSQL, kein Offline-Scheinbeleg
  "lage-quellen-rest-datenbank-test.js", // separater isolierter REST Nachweis; fehlende Umgebung ist kein PASS
  "retention-datenbank-test.js", // eigener fail-closed PostgreSQL-Schritt im Required-Check (HELMUT_REQUIRE_PG=1; Schutz, Batches, Rollback, Abschluss-RPC)
  "retention-konkurrenz-datenbank-test.js", // eigener fail-closed Mehrsitzungsschritt im Required-Check (HELMUT_REQUIRE_PG=1; vollständiges Schema/service_role)
  "ko-abschluss-datenbank-test.js", // eigener fail-closed PostgreSQL-Schritt im Required-Check (HELMUT_REQUIRE_PG=1; Schutzfälle, Batches, Rollback, Rechte)
  "ko-wiedereroeffnung-datenbank-test.js", // echter PostgreSQL-Mehrsitzungsnachweis im bestehenden KO-Pflichtschritt
  "auth-store-cas-datenbank-test.js", // historischer Mengenlauf mit PostgreSQL + PostgREST
  // Separater lokaler OP-03-Nachweis mit isoliertem PostgreSQL, PostgREST und echtem GoTrue.
  // Aufruf im vorbereiteten Prüfstand: node scripts/lokal.js scripts/op03-gotrue-datenbank-test.js
  "op03-gotrue-datenbank-test.js",
  "op03-rls-datenbank-test.js", // vom nativen GoTrue-Einstieg importierter Helfer ohne eigenen Testlauf
  "auth-quellen-kern-datenbank-test.js", // aktueller kleiner PostgreSQL-/PostgREST-Pflichtschritt
  "brandenburg-wp8-migration-datenbank-test.js", // reiner isolierter PostgreSQL-SQL-Vertrag der WP8-Leser-Migrationen (Erstinstallation/Upgrade/Rueckweg); GoTrue nicht erforderlich
  "anbietersteuerung-datenbank-test.js", // eigener Pflichtschritt, fehlendes PostgreSQL gilt nicht als PASS
  "mandatsjobs-loeschvollzug-datenbank-test.js", // eigener Pflichtschritt gegen isolierte PostgreSQL
  "jobqueue-wiedervorlage-belegt-datenbank-test.js", // eigener Pflichtschritt: beleggebundene Wiedervorlage, isolierte PostgreSQL
  "smoke-test.js", // zielt per Default auf die Production-URL
  "understanding-live-smoke.js", // echter HTTP-/LLM-Pfad
  "understanding-eval.js", // Goldset-Eval mit eigener Laufzeit/Reporting, kein PASS/FAIL-Gate
  "gate-realdata-validation.js", // braucht Production-Datenexport
  "gate-shadow-replay.js", // braucht echte DB-Snapshots
  "relational-shadow-compare.js", // Werkzeug gegen echte DB
  "shadow-ingest.js", // Werkzeug
  "shadow-pilot-crawl.js", // echter Crawl
  "pardok-structure-probe.js", // echte Parlaments-Endpunkte
  "pardok-shadow-test.js", // Live XML Leser; eigener PARDOK Workflow, kein Offline Nachweis
  "sprint6-migration-dryrun.js", // Werkzeug gegen DB
  "sprint9b-verify-abrufwege.js", // echtes Netz
  "sprint9b-summary.js", // Reporting-Werkzeug
  "sprint10-preflight-sql.js", // erzeugt SQL, kein Test-Gate
  "understanding-gate-cost-sim.js", // Simulation/Reporting
  "watchdog-eval.js", // Werkzeug (die Test-Variante ist watchdog-eval-test.js)
  "jwt-diagnose.js", // Live-Diagnose-Werkzeug
  // Browser-Smoke braucht ein installiertes Chromium und hat seinen EIGENEN
  // CI-Job (ci.yml "Browser-/Mobile-Smoke"), der Playwright installiert und
  // fail-closed ist. Im Offline-Job liefe er nur als stiller SKIP mit — das
  // täuschte eine Abdeckung vor, die der andere Job wirklich erbringt.
  "browser-smoke-test.js",
  "prosa-vorschau-test.js", // verpflichtend im selben Browserjob, kein stiller Skip
  // Gleiche Begruendung, gleiche Loesung (Korrektur 2026-08-28): Der Z22-Datenbanknachweis
  // braucht eine ECHTE PostgreSQL. Ohne `HELMUT_TEST_PG_HOST` endete er mit Exit 0 — und der
  // Runner kennt nur `exit === 0` => PASS. Er meldete also GRUEN fuer einen Nachweis, den
  // niemand erbracht hat; genau darunter blieb die Abweichung zwischen SQL und Attrappe bei
  // leerer `tenant_id` unentdeckt. Er hat jetzt einen EIGENEN, fail-closed CI-Schritt im Job
  // "Syntax + Offline-Suiten" mit kurzlebigem Postgres-Dienst (HELMUT_REQUIRE_PG=1).
  // Lokal: node scripts/lokal.js scripts/vorbedingung-mandatsfilter-datenbank-test.js
  "vorbedingung-mandatsfilter-datenbank-test.js",
  "lage-backfill.js",
  "presentation-backfill.js",
  "staff-backfill.js",
  "ko-classification-backfill.js",
  "generate-landesmodul-seed.js",
  "generate-source-architecture-seed.js",
  "generate-vapid-keys.js",
  "run-offline-tests.js"
]);

// Die Dateien bleiben erhalten. Auch Bereich, Extended und --only können
// historische Mengenläufe nicht erneut in diese Auswahl holen.
const HISTORISCHE_MENGENSUITEN = new Set([
  "auth-store-cas-test.js", "store-cas-test.js", "session-profil-bulk-test.js", "jobqueue-datenbank-test.js",
  "source-demand-test.js", "lage-vorstart-test.js", "lage-cron-diagnose-test.js",
  "lage-trefferbindung-test.js", "lage-profile-batch-test.js", "lage-quellenfenster-test.js",
  "lage-aktive-fortsetzung-test.js", "lage-check-kapazitaet-test.js", "morgenkapazitaet-test.js",
  "relevanzordnung-test.js", "vorgangsidentitaet-test.js", "mandatsklasse-test.js",
  "admin-profile-inventory-test.js", "admin-ergebnisse-route-test.js", "profile-read-failure-test.js",
  "v3-anbindung-test.js", "verdraengungsschutz-test.js", "kapazitaetsmodell-test.js", "ki-modellzahlen-test.js",
  "skalierung-lastnachweis-test.js", "jobqueue-bereinigung-test.js",
  "starttor-full-packet-transport-test.js", "starttor-original-state-witness-test.js", "github-zugangspruefung-test.js",
  "github-blocker2-publication-policy-test.js", "github-blocker2-readonly-diagnose12-test.js",
  "github-blocker2-durable-cipher-test.js", "github-blocker2-readonly-diagnose-test.js",
  "blocker2-d-historical-binding-test.js", "briefing-pruefaufnahme-test.js", "quellenkontext-ruhe-test.js",
  "briefing-lesediagnose-test.js",
  "prosa-36er-versuch-test.js", "prosa-einordnung-versuch-test.js",
  "verstehen-bund7-test.js", "verstehen-frische3-rest-test.js", "verstehen-frische5-test.js",
  "verstehen-frische16-test.js", "verstehen-frische18-test.js", "verstehen-frische30-test.js", "verstehen-vier-test.js",
  "llm-budget-fairness-test.js", "narrativ-stufen-test.js", "skalierung-simulation-test.js",
  "skalierung-stufen-test.js"
]);
function historischeMengensuite(file) {
  return HISTORISCHE_MENGENSUITEN.has(file) || /^(?:funktionstest|testkohorte|testnachweis)-/.test(file)
    || (file !== "pre500-cron-pause-test.js" && /(?:500|[-_]1000)[-_.]/.test(file));
}

// Der bestehende Einzelfilter läuft durch alle kleinen Morgenpaketfälle. Die
// Suite überspringt bei aktivem Filter ihre alten 100er und 500er Fälle.
const SUITEN_ARGUMENTE = { "morgen-paketnachweis-test.js": ["--filter=."] };

// ── STANDARD: die explizite Kernmenge des Pflichtlaufs ──────────────────────────────
// Diese grosse Kernmenge laeuft nur, wenn der CI-Pruefplan eine konservative Vollpruefung
// verlangt. Aufnahmekriterium ist ein AKTUELLER Vertrag, nicht die Laufzeit: Schutz/Sicherheit,
// grundlegende Vertraege des heutigen Production-Pfads. Abgeschlossene Sprints,
// bereichsspezifische Regressionen (Briefing/Lage/Quellen/Radar/Profil/Matching/Scoring/
// UI/Cron/Landesmodule/PARDOK/…), Simulationen und historische Nachweise gehoeren NICHT
// hierher — sie bleiben unveraendert im Repo und laufen ueber `--extended`.
// Jede Zeile nennt den geschuetzten Vertrag. Aenderungen an dieser Liste sind die einzige
// Stelle, an der ueber den Pflichtumfang entschieden wird.
const STANDARD = new Set([
  "morgenincident-20261218-test.js",
  "helmut-lokal-test.js",
  "helmut-hybrid-test.js",
  "auth-store-partial-test.js",            // Revision, Feldpatch und Konflikt
  // Verbindlicher Kundenausschluss: Import/Write/Aktivierung/Verarbeitung sperren.
  "profil-zulassung-test.js",
  // — Schutz, Sicherheit, Mandantentrennung, Secrets, Auth, CAS/Schreibschutz —
  "netzschutz-test.js",                     // lokaler Netz-/Production-Schutz (fail closed)
  "mandantentrennung-test.js",              // Mandantentrennung (user_id-Filter)
  "cross-tenant-security-test.js",          // Cross-Tenant-Angriffe
  "tenant-guard-test.js",                   // assertTenant/assertTenantRows
  "tenant-neutrality-test.js",              // keine Person bevorzugt/hartkodiert
  "tenant-jwt-test.js",                     // Mandanten-JWT
  "rls-policy-simulation-test.js",          // RLS-Policies
  "security-hardening-sql-test.js",         // SQL-Haertung (GRANT/Policy)
  "p1-security-check.js",                   // P1-Sicherheitsgate (Server/Frontend-Vertrag)
  "privacy-authz-test.js",                  // Zugriffsberechtigung auf personenbezogene Daten
  "privacy-vollstaendigkeit-test.js",       // Datenschutz-Vollstaendigkeit
  "cache-isolation-test.js",                // Cache-Isolation je Mandant
  "secret-redaction-test.js",               // keine Secrets in Ausgaben
  "env-inventar-test.js",                   // Umgebungsvariablen vollstaendig/dokumentiert
  "speicherpfad-schutz-test.js",            // Schutz des gemeinsamen Speicherpfads
  "azure-endpunkt-guard-test.js",           // Azure-Endpunkt Pruefung vor Budget/Senden
  "ai-request-deadline-test.js",            // absolute Providerfrist einschliesslich fließendem Antwortbody
  "synthetik-500-profile-test.js",          // disjunkte Fiktion330/120/50, private Ausgabe und1500 offene Sollpositionen
  "synthetik-500-import-test.js",           // inaktiver Ersatz, vollstaendiges Preimage und privater Rueckweg
  "synthetik-500-native-import-test.js",    // nativer Vollbackup, kompakte SQL und typisierter Vollfeld-CAS
  "synthetik-500-native-pin-test.js",       // nativer Metadatenpin statt behaupteter JSONL-Dateien; neue Auth/Control/Journal-Guards
  "synthetik-500-runtime-test.js",          // eigener Start-/Endvertrag, Paketvarianten und lebender Waechter
  "synthetik-500-nachweis-test.js",         // 1500 Volltexte, native Laufbelege und getrennte Fehlerbilanz
  "synthetik-500-starttor-kapsel-test.js",  // private Historienbindung ohne implizites Import-/Startrecht
  "synthetik-500-kosten-intents-test.js",   // endliche vorbereitete D/R/U-Menge, keine Laufzeitfreigabe
  "synthetik-500-kosten-admission-test.js", // dormante atomare Intentreserve, kein installierter Laufplan
  "synthetik-500-kosten-plan-test.js",      // vollstaendige endliche Kostenpositionen ohne Budgetfreigabe
  "synthetik-500-executor-test.js",         // gebundene Offline-Ablaufvorbereitung und absolute Laufzeitgrenze
  "synthetik-500-production-adapter-test.js", // neuer endlicher Adapter/CAS/Once, ausschliesslich lokale Fakes
  "synthetik-500-date-binding-test.js",     // neue reine Quellen-/Ausfuehrungszeitbindung, unveraenderlicher EU-Vertrag
  "synthetik-500-date-handoff-test.js",     // neue opaque Token-/D/R-/Belegtag-Integration, ausschliesslich lokale Fakes
  "synthetik-500-direct-test.js",            // expliziter direkter500er Vertrag, GO/INSERT/readback/aktive500/Operatorgrenzen
  "blocker2-d-historical-binding-test.js",   // festes B2-Snapshot-Membership, keine erfundene Fachabnahme
  "blocker2-d-historical-context-test.js",   // historische Ausnahme bleibt dem geschlossenen direkten Pfad vorbehalten
  "synthetik-500-direct-dictionary-test.js", // verlustfreie endliche gemeinsame Originaldaten, keine Quellenreduktion
  "streaming-canonical-hash-test.js",        // gleiche Hashwerte auch jenseits der V8-Stringgrenze
  "synthetik-500-direct-vercel-test.js",     // geschuetzter Operatorzugang: bestehende Vercelheader, kein Tokenaufbau, Frist/keinRetry
  "synthetik-500-u-prestage-entry-test.js", // geschlossener Einzel-U Einstieg, ohne reale Effekte
  "synthetik-500-financing-witness-test.js", // echte reine JS-Hashes/Budgetbindung, synthetische Speicherleser
  "synthetik-500-production-adapter-fix1-test.js", // neue FPA1/FPA2 Fehlerzweige, keine Native-/Provider-Aufrufe
  "synthetik-500-production-adapter-fix2-test.js", // neuer FPA3 Journalmarker am Mutationsguard, reine Fakes
  "synthetik-500-expired-predecessor-start-test.js", // immutable abgelaufene U-Pakete und Claim-CAS, kein Netz
  "synthetik-500-provider-routen-test.js",  // gebundenes Quelleninventar aller erkannten Anbieterpfade
  "synthetik-500-review-receipt-test.js",   // private D-Herkunft, exakte R-Bindung und Einmal-Senderiegel
  "synthetik-500-bounded-consumed-d-vertrag-test.js", // private Originalbytes/Requestbindung; keine globale Immutable- oder Startfreigabe
  "synthetik-500-ab-review-v2-test.js",     // explizite Kostenplan-/Executorbindung an den gespeicherten D/R-Vertrag
  "synthetik-500-artikelkontext-kostenbindung-test.js", // identische Runtime-/Plan-/3-Bindung von Artikelprompt und40er Vertrag
  "synthetik-500-eu-service-contract-test.js", // approved closed EU financing/usage contract
  "synthetik-500-eu-daybook-init-test.js", // reine Tagesbuchplanung ohne Reserve, Schreiber oder Laufautoritaet
  "synthetik-500-route-contract-test.js",   // opt-in Route/Deployment/Auth-Auswahl vor Reserve und nach Await-Gates binden
  "supabase-response-timeout-test.js",      // Antwort-Timeout der DB-Engstelle
  "supabase-request-limit-test.js",         // echte Requestfrist <=20s, nur verkuerzbare Aufruffrist
  "bb-quellen-cutover-operator-test.js",     // enger Landesquellen-Cutover und geschuetzter Rueckweg
  "bb-quellen-cutover-baseline-test.js",     // Berlin erhalten, Zustandsdrift und unbekannte Writes sperren
  "realkohorte-500-vertrag-test.js",         // separater inaktiver Realvertrag, Kosten und privater Endweg
  "realkohorte-500-erwartungen-test.js",     // 500 individuelle Voraberwartungen, 1500 ausstehende Positionen
  "realkohorte-500-runtime-test.js",         // Zwei-Phasen-Startschutz, kompakter Endweg, Deadline und Ergebnisbindung
  "befund-27a2-schreibschutz-test.js",      // Messwerkzeug kann strukturell nicht schreiben
  "nachhol-schreibgate-test.js",            // Production-Schreibgate der Nachholskripte
  "store-cas-test.js",                      // CAS im gemeinsamen Store
  "store-read-integrity-test.js",           // Leseintegritaet des Stores
  "auth-store-cas-test.js",                 // CAS des Auth-Stores
  "pipeline-lock-atomic-test.js",           // atomarer Pipeline-Lock
  "profile-auth-decoupling-test.js",        // Profil/Auth entkoppelt
  "reset-timing-seitenkanal-test.js",       // kein Seitenkanal beim Passwort-Reset
  "saas-foundation-test.js",                // keine Personen-Fallbacks, Tenant-Kontext blockt
  "jobqueue-sicherheit-test.js",            // Sicherheit/Mandantentrennung der Warteschlange
  "admin-config-diagnose-test.js",          // Admin-Authz + keine Secrets in der Diagnose
  "historischer-prueftransport-test.js",     // Alt-Nachweise verweigern den echten HTTP-Transport
  "provider-runtime-attestation-test.js",   // enger Cron-Bearer-Laufzeitbeleg ohne DB/Anbieter/Secrets
  "provider-runtime-auth-rebind-test.js",   // neue Nonce/Verifier-Bindung, feste Frist; keine privaten Credentials
  "provider-runtime-single-probe-test.js", // feste Einzelprobe: Auth, echter Mehrprozess-CAS und Kostenriegel; lokaler Testtransport
  "relevanz-tage-runtime-witness-test.js",  // eigener Root-Zweck, echter Relevanzresolver/Fallback, keine Daten/Provider/Secrets
  "postgrest-actor-runtime-witness-test.js", // eigener Root-Zweck: genau ein Metadaten-RPC mit produktiver Key-Auswahl, kein Businessread
  "starttor-original-state-transport-test.js", // absolute Frist auch für Fetch, Stream und Cleanup; nur fiktiver Transport
  "starttor-original-state-witness-test.js", // kompletter Verbraucher, typisierter nativer Zaehler und geschlossener Legacy-/Opt-in-Pfad
  "starttor-counter-head-test.js", // explizite native Null-Zeilen-Form ohne erfundenen xmin; alte Formen bleiben geschlossen
  "starttor-full-packet-transport-test.js", // vollständige500er-Fixture durch echten begrenzten Reader; größere v3-Pakete nur ausdrücklich
  "starttor-preserved-controls-test.js",     // ruhende hashgebundene Altzustände erhalten; keine Claims, Bereinigung oder Wiederholung
  "alarm-payload-test.js",                  // Alarmkanal ohne Inhalte/Secrets
  "login-eine-mutation-test.js",            // genau eine CAS-Mutation je Login
  "invite-flow-test.js",                    // Einmal-Token, keine Enumeration, kein PII
  "jwt-endpoint-diagnose-test.js",          // JWT-Diagnose gibt kein Secret heraus
  "privater-nachweis-transport-test.js",    // Transport privater Inhalte geschuetzt
  "understanding-recovery-test.js",         // Recovery-Pfad verweigert ohne klare Umgebung
  // — Budget, Kosten, KI-Riegel —
  "kosten-limits-test.js",                  // Kostenlimits/Deckel
  "budgetvertrag-test.js",                  // Budgetvertrag
  "llm-budget-test.js",                     // KI-Tagesdeckel
  "llm-reservation-test.js",                // atomare Reservierung
  "llm-budget-fairness-test.js",            // fairer/atomarer Budgetverbrauch
  "tenant-llm-cap-test.js",                 // Mandanten-Deckel (bleibt fuer 500 aus)
  "profile-budget-constraint-test.js",      // ungueltiges Budget kein Serverfehler/Datenverlust
  "testkosten-budget-test.js",              // atomare Testkosten-Wahrheit
  "lage-betriebsprofil-schema-test.js",       // exakte Profilpaare im Betriebs-Lagegenerator
  "betriebskosten-budget-test.js",         // atomarer Einprofil-Tages-/Gesamtdeckel
  "betriebsquellen-test.js",                // echte Clusterform und Profilrelevanz
  "bb-proof-no-paid-model-test.js",         // Einprofilbindung und weiterhin 0 KI im No-Paid-Pfad
  "pre500-cron-pause-test.js",              // aktuelle Tageskette, historische Zeitplaene unveraendert
  "zeitplan-konfig-test.js",                // Pfade, Zeiten und Reihenfolge des Ausgabezeitplans
  "verstehen-restzeit-test.js",             // Restzeitwache vor bezahltem Modellaufruf
  // — aktueller 500er-Schutzvertrag —
  "verstehen-169-neuversuch-test.js",       // 169er Neuversuchsvertrag (PR524, Production)
  "verstehen-169-kosten-deckel-test.js",    // harter 0,80-USD-Laufdeckel
  "verstehen-cas-vertrag-test.js",          // CAS-/Quittungsvertrag des Verstehens
  "vorgangs-belegfenster-test.js",          // auch Kandidat6–8 anhand seiner tatsächlichen Quellen prüfen
  "vorgangs-amtliche-sachbindung-test.js",  // Dokumentformeln/Ressortlabels ersetzen keinen Sachgegenstand
  "vorgangs-titelgegenstand-test.js",       // ein langes Titelwort allein bildet keinen Sammelvorgang
  "dip-vorgangsbezug-test.js",             // geschlossene Amtsbezuge trennen fachfremde Vorgaenge
  "dip-resolver-runtime-witness-test.js",  // feste Codeproben vor jedem Account-/Profilzugriff
  "vorgangs-landesort-sachbindung-test.js", // gebundener Landesort ersetzt keinen Titelgegenstand
  "verstehen-rest15-test.js",              // unbegonnene Restmenge, keine Wiederaufnahme
  "lage-pruefaufwand-test.js",              // isolierter Medium-Vergleich mit echten Fehlabsätzen
  "lage-pruefaufwand-transport-test.js",     // tatsaechlich serialisierte Denkstufe minimal/low/medium
  "lage-vorstart-test.js",                 // einmaliger Lagecheck mit festen Kosten-/Zeitgrenzen
  "lage-tagesbezug-test.js",               // relative Quellentage nicht ins neue Briefing verschieben
  "lage-datumsbindung-test.js",            // kein Ereignisdatum aus Publikationsmetadaten
  "verstehen-frische16-test.js",            // neuer gebundener16er Auftrag und Kostenstart am UTC-Tageswechsel
  "verstehen-frische18-test.js",            // neuer gebundener18er Auftrag, 0,65-USD-Grenze und eigene Quittung
  "verstehen-frische30-test.js",            // eigener gebundener30er Auftrag, keine alte Wiederaufnahme
  "verstehen-einmalig-test.js",             // Fachgrenzen des einmaligen Laufs
  "verstehen-rueckstand-test.js",           // Rueckstandslogik
  "verstehen-wiederaufnahme-test.js",       // Wiederaufnahmepfad
  "testfenster-null500-test.js",            // 500er-Fenster: Planung/Verweigerung, rein lesend
  "verdraengungsschutz-test.js",            // die fuenf realen Profile werden nicht verdraengt
  "funktionstest-500-test.js",              // Sicherheitsrahmen des 500er-Funktionstests
  "kapazitaet-500-test.js",                 // 500er Kapazitaets-/Aufrufdeckel
  "planung-500-durchsatz-test.js",          // 500er Planer/Aufrufvolumen
  "quellenvorlauf-500-test.js",             // Grenzen des 500er Quellen-Vorlaufs
  "test-kohorte-500-test.js",               // Kohortentrennung, neutrale Kennungen
  "testkohorte-direkt500-test.js",          // Direktvertrag/Kohortentrennung A/B/C
  "testkohorte-vorwaerts-test.js",          // Vorwaertsweg nur unter allen Riegeln scharf
  "testkohorte-vorwaerts-cli-test.js",      // CLI-Vorschau folgenlos
  "testkohorte-testende-test.js",           // automatisches Testende/Rueckweg
  "testkohorte-betrieb-test.js",            // Betriebsriegel der Kohorte
  "testkohorte-stufen-test.js",             // Stufenreihenfolge A/B/C
  "testkohorte-provisionierung-fehler-test.js",
  "testkohorte-provisionierung-inaktiv-test.js",
  "testnachweis-ziel500-test.js",           // 500er Nachweisvollstaendigkeit
  "testnachweis-ergebnisse-test.js",        // Ergebniswahrheit des 500er Nachweises
  "bereichsabnahme-500-test.js",            // lokaler 500er Bereichsabnahme-Aggregator (fail-closed: 500 Profile/1500 Paare)
  "github-blocker2-readonly500-test.js",     // B2-Nurleser mit verschluesselten 500er Betreiberbelegen
  "github-blocker2-publication-policy-test.js", // Exact operator policy binding of runtime identities/all500
  "publication-eligibility-test.js",        // Generic default-inert publication hold, real read paths/cache
  "quellenrechte-anzeige-test.js",          // Gespeicherte Inhalte gesperrter Quellen erscheinen auf keinem Kundenweg
  "github-blocker2-durable-cipher-test.js",  // Cipher-Zwischenstaende und reale Abbruchsignale ohne Production
  "blocker2-cipher-parts-test.js",           // Begrenzter Ciphertransport ohne Productionzugriff
  "briefing-pruefaufnahme-test.js",         // RO-Eingaben der inaktiven, geschlossenen synthetischen Kohorten
  "briefing-lesediagnose-test.js",           // Sichere B2-Fehlerklassen statt verschluckter Lesefehler
  "briefing-speicher-lesediagnose-test.js",  // B2-Timeoutphase, echte Versuche und isolierte Transportmetadaten
  "briefing-kandidatenzeit-test.js",         // Auditkorrektur ist kein neuer Quellenanlass; echte Builder
  "briefing-anzeigetitel-test.js",           // Deterministischer, belegter Kurztitel ohne KI
  "briefing-versorgung-test.js",             // Versorgungsengpass vor Fachstatus; kein kuenstlicher Tagesanlass
  "briefing-ereignisteilmitglieder-test.js", // Eigene Teilrollen-/Quellen-/Consumer-Driftfaelle
  "briefing-ereignisgruppen-test.js",        // Quellengebundene Ereignisgruppe; vollständige Mitglieder erhalten
  "github-blocker2-readonly-diagnose-test.js", // Fester Einzeleingabe-/Ciphervertrag, kein neuer500er Lauf
  "github-blocker2-readonly-diagnose12-test.js", // Eigener quellgebundener BT012-Einstieg, alter122er bleibt erhalten
  "briefing-pruefaufnahme-500-test.js",     // Pruefaufnahme des 500er Briefingnachweises
  "github-direkt500-test.js",               // 500er Direkt-Runner (No-Write/Quellensperre)
  "github-null500-ende-test.js",            // 500er Rueckweg auf null
  "github-testfenster-500-test.js",         // 500er Testfenster-Runner
  "github-briefingnachweis-500-test.js",    // 500er Briefingnachweis-Runner
  "github-privater-inhaltsnachweis-500-test.js",
  "github-quellenkontext-500-test.js",
  // — grundlegende Vertraege des heutigen Production-Pfads —
  "flags-test.js",                          // Feature-Flags Default AUS
  "source-mode-test.js",                    // Quellenwahrheit relational
  "migrations-organisation-test.js",        // Migration/Rollback-Namensregel
  "current-state-groesse-test.js",          // CURRENT_STATE-Groessengrenze
  "offline-suite-auswahl-test.js",          // dieser Standard-/Extended-Vertrag
  "ci-pruefplan-test.js",                    // risikobasierte CI-Auswahl bleibt fail closed
  "quellenpflicht-vertrag-test.js",         // Belegpflicht (jedes Element traegt Quelle)
  "quellenpflicht-faelle-test.js",          // Belegpflicht-Faelle
  "profil-stellvertretung-integration-test.js", // nur stellvertretende Ausschuesse: Import->Storage->Reife->Pakete->Quellen (kein Rollenwechsel)
  "ki-antwortvertrag-test.js",              // zentrale KI-HTTP-Engstelle
  "contract-snapshot-test.js",              // Server->Frontend-Vertrag /api/app/start
  "jobqueue-vertrag-test.js",               // Warteschlangenvertrag
  "jobdispatch-vertrag-test.js",            // Job-Dispatch-Vertrag
  "scalable-pipeline-flag-test.js",         // Flag-Grenzen der skalierbaren Pipeline
  "warteschlangenwache-vertrag-test.js",    // Warteschlangenwache/Zustandsklassen
  "warteschlange-parallelitaet-test.js",    // Parallelitaet der Warteschlange
  "understanding-gate-test.js",             // politische Vorpruefung vor dem Verstehen
  "understanding-gate-arm-test.js",         // Gate-Riegel
  "understanding-gate-integration-test.js", // Gate ist im Pfad verdrahtet
  "dedup-findings-test.js",                 // Dedup-Kennungswahrheit
  "berlin-rbmskzl-current-test.js",          // heutiger amtlicher H4-Artikel; Fremdmodule weiter gesperrt
  "source-dedupe-test.js",                  // Quellen-Deduplizierung
  "abdeckungspruefung-test.js",             // Quellenrollen, Inhalte und Aktualität
  "betriebsabdeckung-test.js",              // Tatsächlicher Katalog statt Seed als Betriebsbeleg
  "hetzner-quellenworker-test.js",           // Standalone Prozess und geschützte Umschaltung
  "worker-queue-quittung-test.js",           // Bestätigte Vertagung, Wiederzustellung und Laufstatus
  "scalable-pipeline-wiedervorlage-belegt-test.js", // Beleggebundene Wiederaufnahme der 16 reparierbaren Quellenfehler
  "morgen-paket-nachzug-test.js",          // Automatischer Paketnachzug nur nach Nachlieferung
  "cron-abdeckung-test.js",                 // Gemeinsamer Abschluss aller Quellencron-Pfade
  "fach-parteiquellen-test.js",             // Gleiche Zuordnung für Fachgebiete und Parteien
  "landesmodule-deutschland-test.js",        // Gleiches Landesmodell und echte Parserbelege
  "sachsen-medienservice-test.js",           // Begrenzter amtlicher JSON-Abruf und ehrliche Belegmetadaten
  "quellen-ergaenzungsplan-test.js",         // Ergänzungen ohne Überschreiben des Bestands
  "neutrale-quellenzuordnung-plan-test.js"   // Genau begrenzte Neutralitätskorrektur mit Rückweg
].filter((file) => !historischeMengensuite(file)));

// Schneller universeller Kern fuer normale Codeaenderungen. Diese Suiten sind
// bewusst kurz und decken zentrale Sicherheits- und Schnittstellenvertraege ab.
// Die grosse STANDARD-Menge bleibt fuer kritische, zentrale oder unklare Aenderungen.
const FAST_CORE = new Set([
  "morgenincident-20261218-test.js",
  "profil-zulassung-test.js",
  "mandantentrennung-test.js",
  "cross-tenant-security-test.js",
  "tenant-guard-test.js",
  "tenant-neutrality-test.js",
  "secret-redaction-test.js",
  "source-mode-test.js",
  "flags-test.js",
  "p1-security-check.js",
  "saas-foundation-test.js",
  "quellenpflicht-vertrag-test.js",
  "ki-antwortvertrag-test.js",
  "contract-snapshot-test.js",
  "profile-auth-decoupling-test.js",
]);

// Freigabevertrag für die reguläre Morgenausgabe. Belegklassen aus #1635
// laufen auch dann, wenn der übrige Prüfplan nur einen Fachbereich auswählt.
const MORGENPFLICHT = new Set([
  "morgenincident-20261218-test.js",
  "worker-queue-quittung-test.js",
  "quellen-inhaltsversorgung-queue-test.js",
  "verarbeitungskern-artikel-test.js",
  "health-watch-test.js",
  "health-watch-alarm-test.js",
  "health-watch-supabase-test.js",
  "admin-einfach-test.js",
  "app-start-ausfall-test.js",
  "anbieterausfall-test.js",
  "artikel-versionskonflikt-test.js",
  "ausschuesse-quellenbindung-test.js",
  "akteursrollen-erhalten-test.js",
  "ki-antwortvertrag-test.js",
  "understanding-schema-diagnose-test.js",
  "understanding-ebenen-konsistenz-test.js",
  "understanding-fachthemen-test.js",
  "verstehen-einmalig-test.js",
  "lage-ergaenzung-test.js",
  "lage-pruefquellen-test.js",
  "lage-verarbeitungsbeleg-test.js",
  "hetzner-briefing-units-test.js",
  "briefing-speicher-lesediagnose-test.js",
  "betriebskosten-budget-test.js",
  "jobqueue-heartbeat-test.js",
  "zeitplan-konfig-test.js",
  "morgen-paketnachweis-test.js",
  "morgen-abdeckung-test.js",
  "quellen-stoerfall-morgen-test.js",
  "quellen-faelligkeiten-test.js",
  "tagespaket-ruhelage-test.js",
  "tagespaket-auslieferung-test.js",
  "morgen-paket-nachzug-test.js",
  "quellen-mandatskonstellationen-test.js",
  "cross-tenant-security-test.js",
  "cron-abdeckung-test.js",
  "radar-artikelbindung-test.js",
  "radar-ohne-doppelung-test.js"
]);

// Alle Suiten, die der Runner sammelt (Standard + alles Weitere). Die Sammlung ist die
// VOLLSTAENDIGE Offline-Regression und der erweiterte Lauf; der Standardlauf ist die
// Teilmenge STANDARD (siehe oben).
function collectSuites() {
  return fs
    .readdirSync(path.join(ROOT, "scripts"))
    .filter((f) => f.endsWith(".js"))
    .filter((f) => !DENYLIST.has(f))
    .filter((f) => !historischeMengensuite(f))
    // Review-Fix: adversarial-gesamttest.js endet nicht auf "-test.js" und lief
    // dadurch in KEINEM CI-Pfad — der Namensfilter kennt das Muster jetzt explizit.
    .filter((f) => f.endsWith("-test.js") || f.endsWith("gesamttest.js") || f === "p1-security-check.js")
    .sort();
}

// Der kanonische Standardlauf (identisch mit dem CI-Gate): NUR die explizite Kernmenge.
// Eine neue Testdatei ist damit NICHT automatisch Pflicht — siehe Kopfkommentar.
function standardSuites() {
  return collectSuites().filter((f) => STANDARD.has(f));
}

// Liest den Wert nach einem Schalter bis zum naechsten Schalter (auch mehrere Argumente).
function wertNach(args, flag) {
  const i = args.indexOf(flag);
  if (i < 0) return null;
  const teile = [];
  for (let j = i + 1; j < args.length; j++) {
    if (String(args[j]).startsWith("--")) break;
    teile.push(args[j]);
  }
  return teile.join(" ");
}

function main() {
  const args = process.argv.slice(2);
  const listOnly = args.includes("--list");
  const extended = args.includes("--extended");
  const fastCore = args.includes("--fast-core");
  const nurBereich = args.includes("--nur-bereich");
  const morgenpflicht = args.includes("--morgenpflicht");
  const ohneMorgenpflicht = args.includes("--ohne-morgenpflicht");
  if (morgenpflicht && args.some(arg => !["--morgenpflicht", "--list"].includes(arg))) {
    console.error("[run-offline-tests] Die Morgenpflicht kann nicht eingeschränkt werden.");
    return 1;
  }
  const onlyIdx = args.indexOf("--only");
  const only = onlyIdx >= 0 ? args[onlyIdx + 1] : null;

  const alle = collectSuites();
  const AUSWAHL = require("./bereichsauswahl.js");

  // Uebersicht der Bereiche (Kontrolle/Doku): Name und zusaetzliche Suiten ohne Standard.
  if (args.includes("--bereiche")) {
    for (const name of Object.keys(AUSWAHL.BEREICHE).sort()) {
      const suiten = AUSWAHL.suitenFuerBereiche(alle, [name]).filter((f) => !STANDARD.has(f));
      console.log(`${name.padEnd(24)} ${String(suiten.length).padStart(3)} zusaetzliche Suiten`);
    }
    return 0;
  }

  // Sicherheitsnetz: ein Standard-Name, den collectSuites() nicht kennt (Tippfehler oder
  // umbenannte/entfernte Datei), wuerde den Pflichtlauf sonst STILL verkleinern. Das muss
  // laut scheitern, nicht leise durchrutschen.
  const fehlend = [...STANDARD].filter((f) => !alle.includes(f));
  if (fehlend.length) {
    console.error(`[run-offline-tests] STANDARD nennt ${fehlend.length} Suite(n), die nicht gesammelt werden: ${fehlend.join(", ")}`);
    console.error("  > Bitte Tippfehler/Umbenennung in STANDARD korrigieren — sonst laeuft der Pflichtlauf unvollstaendig.");
    return 1;
  }

  // Modus: Standard (Default), erweitert (alles) oder Bereich (automatische Fachregression).
  let auswahlInfo = null;
  let suites;
  if (morgenpflicht) {
    const fehlendeMorgensuiten = [...MORGENPFLICHT].filter(f => !alle.includes(f));
    if (fehlendeMorgensuiten.length || MORGENPFLICHT.size === 0) {
      console.error("[run-offline-tests] Morgenpflicht unvollständig:", fehlendeMorgensuiten.join(", "));
      return 1;
    }
    suites = [...MORGENPFLICHT].sort();
  } else if (extended) {
    suites = alle.slice();
  } else if (fastCore) {
    const fehlendFast = [...FAST_CORE].filter((f) => !alle.includes(f));
    if (fehlendFast.length) {
      console.error(`[run-offline-tests] FAST_CORE nennt fehlende Suite(n): ${fehlendFast.join(", ")}`);
      return 1;
    }
    suites = alle.filter((f) => FAST_CORE.has(f));
  } else {
    const aendert = wertNach(args, "--aendert");
    const bereichArg = wertNach(args, "--bereich");
    const basis = nurBereich ? [] : standardSuites();
    let bereichsSuiten = [];
    if (aendert != null) {
      const dateien = String(aendert).split(/[\s,]+/).filter(Boolean);
      auswahlInfo = AUSWAHL.bereichsSuiten(dateien, alle, STANDARD);
      bereichsSuiten = auswahlInfo.suiten;
    } else if (bereichArg != null) {
      const namen = String(bereichArg).split(/[\s,]+/).filter(Boolean);
      const unbekannt = namen.filter((n) => !AUSWAHL.BEREICHE[n]);
      if (unbekannt.length) {
        console.error(`[run-offline-tests] Unbekannte Bereiche: ${unbekannt.join(", ")}`);
        console.error(`  Verfuegbar: ${Object.keys(AUSWAHL.BEREICHE).sort().join(", ")}`);
        return 1;
      }
      const ziele = [...namen].sort();
      bereichsSuiten = AUSWAHL.suitenFuerBereiche(alle, ziele).filter((f) => !STANDARD.has(f));
      auswahlInfo = { bereiche: ziele, zielBereiche: ziele, konservativ: false, unbekannt: [], querschnitt: false, suiten: bereichsSuiten };
    }
    // Vereinigung: Standard + Bereich, ohne Doppelaeufe.
    suites = [...new Set([...basis, ...bereichsSuiten])].sort();
  }
  if (ohneMorgenpflicht) suites = suites.filter(f => !MORGENPFLICHT.has(f));
  if (only) suites = suites.filter((f) => f.includes(only));
  if (only && !listOnly && suites.length === 0) {
    console.error(`[run-offline-tests] Keine aktive Suite passt zu --only ${only}.`);
    return 1;
  }

  if (auswahlInfo && !listOnly) {
    console.log(`Bereichsauswahl: ${auswahlInfo.zielBereiche.join(", ") || "keine"}`);
    if (auswahlInfo.querschnitt) console.log("  Zentrale/geteilte Kerndatei geaendert -> konservative Sammelmenge (alle Bereiche).");
    if (auswahlInfo.unbekannt.length) console.log(`  FAIL CLOSED: ${auswahlInfo.unbekannt.length} relevante Datei(en) ohne Bereichszuordnung -> konservative Sammelmenge: ${auswahlInfo.unbekannt.join(", ")}`);
    if (!auswahlInfo.zielBereiche.length) console.log("  Keine fachlich relevanten Aenderungen (z. B. nur Dokumentation) -> keine zusaetzlichen Bereichstests.");
    console.log(`  Bereichs-Suiten (ohne Standard-Doppellaeufe): ${auswahlInfo.suiten.length}`);
  }

  const modus = morgenpflicht ? "Morgenpflicht"
    : extended ? "erweitert = vollstaendige Regression"
    : (fastCore ? "Schnellkern = zentrale Schutzvertraege"
      : ((auswahlInfo || nurBereich) ? "Bereich = automatische Fachregression" : "Standard = Pflichtlauf"));

  if (listOnly) {
    suites.forEach((f) => console.log(f));
    console.log(`\n${suites.length} Offline-Suiten (${modus})`);
    if (!morgenpflicht && !extended && !auswahlInfo) {
      const rest = alle.filter((f) => !STANDARD.has(f));
      console.log(`Nicht im Standardlauf (nur mit --extended bzw. \`npm run test:offline:extended\`): ${rest.length} Suiten`);
    }
    return 0;
  }

  const failed = [];
  const netAttempts = [];
  const started = Date.now();
  for (const suite of suites) {
    const t0 = Date.now();
    // --require dieser Datei = technischer Offline-Zwang (siehe Kopfkommentar);
    // NO_NETWORK_TESTS=1 aktiviert den Guard und steht künftig auch lib-Code
    // (z. B. ai.js/crawler.js) als Fetch-Guard-Signal zur Verfügung.
    const suiteArgs = SUITEN_ARGUMENTE[suite] || [];
    const res = spawnSync(process.execPath, ["--require", __filename, path.join("scripts", suite), ...suiteArgs], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 180000,
      env: {
        ...process.env,
        HELMUT_OFFLINE_TEST: "1",
        NO_NETWORK_TESTS: "1",
        // Nur fuer die Suiten aus WERKZEUG_VERWEIGERUNG: Umgebungspruefung aus,
        // LAUFZEITSPERRE bleibt an (siehe scripts/lokaler-netzschutz.js).
        ...(WERKZEUG_VERWEIGERUNG.has(suite) ? { HELMUT_SCHUTZ_SIMULIERTE_UMGEBUNG: "ja" } : {})
      }
    });
    const ms = Date.now() - t0;
    // Blockierte Netz-Versuche einsammeln — auch wenn die Suite den Fehler
    // fängt und grün endet, soll der Versuch am Ende sichtbar sein.
    const ausgabe = `${res.stdout || ""}\n${res.stderr || ""}`;
    const netzversuch = ausgabe.includes(NET_GUARD_MARKER);
    if (netzversuch) netAttempts.push(suite);
    const ausgelassen = /^ *\[?(?:SKIP(?:PED)?|OFFEN)\b/im.test(ausgabe);
    const ok = res.status === 0 && (!morgenpflicht || (!ausgelassen && !netzversuch));
    if (morgenpflicht && ausgelassen) console.error(`Pflichtsuite hat einen Nachweis ausgelassen: ${suite}`);
    if (!ok) {
      failed.push(suite);
      console.log(`FAIL  ${suite} (${ms}ms, exit=${res.status})`);
      // Keep the failed suite identifiable through the checks API when the
      // separate job-log download is unavailable. Preserve the test outcome.
      if (process.env.GITHUB_ACTIONS === "true") {
        const detail = `${suite}; exit=${res.status}; signal=${res.signal || "none"}; error=${res.error?.code || "none"}`;
        const escaped = detail.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
        console.log(`::error title=Offline suite failed::${escaped}`);
      }
      const zeilen = `${res.stdout || ""}\n${res.stderr || ""}`.trim().split("\n");
      // Diagnose-Fix 2026-08-03: der Auszug "letzte 15 Zeilen" verfehlt bei langen
      // Suiten genau die Zeile, die den Fehlschlag BENENNT. Beim CI-Flackern vom
      // 03.08. (Lauf 30806535691, reset-timing-seitenkanal-test.js, "79 passed,
      // 1 failed") war aus dem Log deshalb nicht ablesbar, WELCHE der 80 Pruefungen
      // rot war — die Ursachensuche musste raten. Die FAIL-Zeilen der Suite werden
      // jetzt zusaetzlich ausgegeben (gedeckelt, damit ein Totalausfall das Log
      // nicht flutet). Das versteckt nichts und aendert kein Ergebnis.
      const eigeneFails = zeilen.filter((l) => /^\s*FAIL\b/.test(l));
      if (eigeneFails.length) {
        console.log(eigeneFails.slice(0, 20).join("\n").replace(/^/gm, "      "));
        if (eigeneFails.length > 20) console.log(`      … ${eigeneFails.length - 20} weitere FAIL-Zeilen`);
      }
      const tail = zeilen.slice(-15).join("\n");
      console.log(tail.replace(/^/gm, "      "));
    } else {
      console.log(`PASS  ${suite} (${ms}ms)`);
    }
  }

  const secs = Math.round((Date.now() - started) / 1000);
  console.log(`\n${suites.length - failed.length}/${suites.length} Suiten grün in ${secs}s (${modus})`);
  if (netAttempts.length) {
    console.log(`${NET_GUARD_MARKER} Suiten mit blockierten Nicht-Localhost-Verbindungen: ${netAttempts.join(", ")}`);
  }
  if (failed.length) {
    console.log(`Fehlgeschlagen: ${failed.join(", ")}`);
    return 1;
  }
  return 0;
}

if (require.main === module) {
  // ZENTRALER SCHUTZ (OP-30-Korrektursprint, 2026-08-08). Der Runner-eigene Guard unten
  // bleibt als zweite, unabhaengige Schicht bestehen — aber die ERSTE Schicht ist jetzt
  // `scripts/lokaler-netzschutz.js`. Grund: der Runner-Guard griff ausschliesslich im
  // Preload-Pfad und liess jeden Direktaufruf ungeschuetzt; genau dort entstand der
  // versehentliche Production-Lesezugriff. Der zentrale Schutz prueft zusaetzlich die
  // Umgebung (Zugangsdaten, Datenbankadressen, Quellenmodus) und bricht fail closed ab.
  require("./lokaler-netzschutz.js");
  // Beim langen `--list --extended` kann ein sofortiges process.exit() unter
  // Linux die noch gepufferte stdout-Pipe abschneiden. Der Auswahlvertrag sieht
  // dann nur einen Teil der Suiten, obwohl der Kindprozess Exit 0 meldet.
  // exitCode erhaelt denselben Erfolg/Fehlerstatus und laesst stdout auslaufen.
  process.exitCode = main();
} else if (process.env.NO_NETWORK_TESTS === "1") {
  // Als --require-Preload in einem Testprozess geladen -> Offline-Zwang aktiv.
  installNetGuard();
}

// Fuer den Auswahl-Vertragstest (scripts/bereichsauswahl-test.js): die Kernmenge und die
// Sammlung lesbar machen, ohne den Runner als Prozess zu starten.
module.exports = { STANDARD, FAST_CORE, MORGENPFLICHT, collectSuites, standardSuites, historischeMengensuite, SUITEN_ARGUMENTE };
