"use strict";

// Katalog reproduzierbarer Fehlerszenarien der lokalen Testumgebung.
//
// Kein neues Testsystem: jedes Szenario verweist auf VORHANDENE Tests/Pruefstand-Varianten. Der Katalog
// bindet sie an den dokumentierten Vorfall oder den Vertrag der Stoerungsprobe und macht sie einzeln und wiederholbar
// ausfuehrbar:  node scripts/helmut-lokal.js szenario <id>   — nach der Reparatur einfach erneut.
//
// art "tests":      vorhandene Offline-Suiten (scripts/*-test.js), jeweils ueber scripts/lokal.js
// art "pruefstand": Variante des produktionsnahen Quellenpruefstands (PostgreSQL+PostgREST+worker.js+api)
//                   mit optionaler Fehlerinjektion (KI, Datenbank, Neustart)
// status: "nicht-abschliessend-ausgewertet"  Szenario ist angelegt, aber noch ohne belastbares Ergebnis (Grund am Eintrag)
// erwartet: "bestanden"          Reparatur-/Regressionsszenario: gruen ist der Sollzustand
//           "auswirkung-sichtbar" Fehlerinjektion ohne Garantie im Produkt: ein Fehlschlag des Szenario-Vertrags ist die
//                                 BEOBACHTETE Auswirkung (Befund), kein defekter Lauf; gruen waere die Robustheit
// ursprung: "vorfall"  = in Production beobachtet und belegt (Betriebsdoku oder PR)
//           "probe"    = lokaler Vertrags- oder Stoerungstest; kein Beleg fuer einen Produktionsvorfall

const SZENARIEN = Object.freeze([
  { id: "quellenquittung-fremdauftrag-20261209", titel: "Abrufquittung wartet auf fremde Artikelauftraege", ursprung: "vorfall",
    beleg: "docs/betrieb/quellenquittung-ohne-fremdauftrag-20261209.md", art: "tests",
    tests: ["artikel-versionskonflikt-test.js", "worker-queue-quittung-test.js"] },
  { id: "berlin-lpd-hostwechsel-20261208", titel: "Berlin-LPD-Feed: Hostwechsel (allowedHost ohne www)", ursprung: "vorfall",
    beleg: "docs/betrieb/berlin-lpd-feed-production-umstellung-20261208.md", art: "tests",
    tests: ["berlin-lpd-hostbindung-test.js", "berlin-lpd-feed-test.js"] },
  { id: "artikelauftraege-blockierend-20261208", titel: "19 blockierende Pflichtartikelauftraege", ursprung: "vorfall",
    beleg: "docs/betrieb/artikelauftraege-ursachen-20261208.md", art: "tests",
    tests: ["quellen-inhaltsversorgung-queue-test.js", "artikelkontext-beschaffung-test.js", "vorgangs-bestand-lesefehler-test.js"] },
  { id: "morgen-teilversorgung-20261208", titel: "Morgenbriefing 08.12.: Teilversorgung", ursprung: "vorfall",
    beleg: "docs/betrieb/quellen-originalinhalt-20261208.md", art: "tests",
    tests: ["artikel-versionskonflikt-test.js", "cron-abdeckung-test.js", "quellen-inhaltsversorgung-anschluss-test.js"] },
  { id: "morgenabbruch-0710-20261206", titel: "07:10-Abbruch, fehlendes 07:20-Fenster, unvollstaendiges Tagespaket", ursprung: "vorfall",
    beleg: "docs/betrieb/morgenversorgung-abbruch-20261206.md", art: "tests",
    tests: ["quellen-automatik-test.js", "briefing-fenster-checkpoint-test.js", "cron-fairness-test.js", "tagespaket-auslieferung-test.js"] },
  { id: "artikel-dubletten-20261205",
    titel: "Artikelversorgung: drei Dublettenklassen", ursprung: "vorfall",
    beleg: "docs/betrieb/artikelversorgung-dubletten-20261205.md", art: "tests",
    tests: ["artikel-versionskonflikt-test.js", "verarbeitungskern-rohbestand-test.js"] },
  { id: "morgenreparatur-replay-20261128", titel: "Morgenversorgung 28.11.: gezielte Reparatur (Replay)", ursprung: "vorfall",
    beleg: "docs/betrieb/morgenreparatur-20261128.md", art: "tests", tests: ["morgen-reparatur-replay-test.js"] },
  { id: "auth-cas-schreiblast-20261208", titel: "Kontospeicher: CAS-Schreiblast (mit lokaler Datenbank)", ursprung: "vorfall",
    beleg: "docs/betrieb/auth-cas-schreiblast-20261208.md", art: "tests", tests: ["auth-quellen-kern-datenbank-test.js"], datenbank: true },
  { id: "bundestag-503-nachholung", titel: "Simulierter Bundestag-503: Teilfassung und Nachholung am selben Tag", ursprung: "probe",
    beleg: "docs/betrieb/quellen-monatssimulation-20261125.md", art: "pruefstand", variante: "wiederanlauf" },
  { id: "pilot-morgen-sauber", titel: "Sauberer simulierter Morgen (synthetisches Bundestagsmandat)", ursprung: "probe",
    beleg: "docs/betrieb/quellenpruefstand-20261119.md", art: "pruefstand", variante: "sauberer-morgen" },
  { id: "live-plan", titel: "Zwei Betriebstage mit dem heutigen Abrufplan aus Production und unveränderter Rechteliste", ursprung: "probe",
    beleg: "docs/betrieb/lokale-produktionsumgebung-20261209.md", art: "pruefstand", variante: "live-plan" },
  { id: "live-woche", titel: "Sieben Betriebstage mit dem heutigen Abrufplan, drei Mandaten und festen Störungen", ursprung: "probe",
    beleg: "docs/betrieb/lokale-produktionsumgebung-20261209.md", art: "pruefstand", variante: "live-woche" },
  { id: "pilottag", titel: "Ein regulärer Betriebstag vom Quellenplan bis zur letzten Kundenausgabe", ursprung: "probe",
    beleg: "docs/betrieb/lokale-produktionsumgebung-20261209.md", art: "pruefstand", variante: "pilottag" },
  { id: "pilottage", titel: "Zwei reguläre Betriebstage mit Queue- und Budgetwechsel", ursprung: "probe",
    beleg: "docs/betrieb/pilotabnahme-zwei-tage-20261210.md", art: "pruefstand", variante: "pilottage" },
  { id: "morgen-artikelluecke", titel: "Ein gescheiterter Pflichtartikel bei belegter Tagespriorität", ursprung: "probe",
    beleg: "docs/betrieb/quellenquittung-ohne-fremdauftrag-20261209.md", art: "pruefstand", variante: "morgen-artikelluecke" },
  { id: "worker-prozess-wiederanlauf", titel: "Echter Worker-Neustart mit Lease und gebundenem Morgenpaket", ursprung: "probe",
    beleg: "docs/betrieb/lokale-produktionsumgebung-20261209.md", art: "pruefstand", variante: "worker-prozess-wiederanlauf" },
  { id: "worker-auftragsabbruch", titel: "Abbruch nach echtem Quellenclaim und gebundene Wiederaufnahme", ursprung: "probe",
    beleg: "docs/betrieb/lokale-produktionsumgebung-20261209.md", art: "pruefstand", variante: "worker-auftragsabbruch" },
  { id: "pilot-relevanz-vertrag",
    titel: "Pilotprofil: Relevanzrangfolge und Entscheidungen (E2E-Vertrag, 97 Pruefungen)", ursprung: "probe",
    beleg: "docs/roadmap/punkt-25-e2e-nachweis.md", art: "tests", tests: ["matching-pilot-e2e-vertrag-test.js"] },
  { id: "kapazitaet-zwei-tage", titel: "Zwei simulierte Arbeitstage mit 754 Altauftraegen, Speichergrenze, Poolengpass", ursprung: "probe",
    // NICHT ABSCHLIESSEND AUSGEWERTET: vier Mac-Laeufe (09.12.2026) endeten durch Umgebungsgrenzen (Pruefstand-Zeitgrenze 24 min,
    // dann Test-JWT 1 h), nie durch ein Produktergebnis; ein fuenfter Lauf wurde bewusst abgebrochen. Kein Kapazitaetsbefund.
    status: "nicht-abschliessend-ausgewertet",
    beleg: "docs/betrieb/quellenpruefstand-20261119.md", art: "pruefstand", variante: "zwei-tage" },
  { id: "ki-fehlformat", erwartet: "auswirkung-sichtbar", titel: "KI liefert ungueltiges JSON (erster Modellaufruf)", ursprung: "probe", art: "pruefstand",
    variante: "sauberer-morgen", optionen: { kiFehler: "fehlformat:1" } },
  { id: "ki-ratenlimit-429", erwartet: "auswirkung-sichtbar", titel: "Azure-Ratenlimit 429 (erster Modellaufruf)", ursprung: "probe", art: "pruefstand",
    variante: "sauberer-morgen", optionen: { kiFehler: "limit-429:1" } },
  { id: "ki-timeout", erwartet: "auswirkung-sichtbar", titel: "Azure antwortet nicht (Timeout des Produktcodes, 20 s)", ursprung: "probe", art: "pruefstand",
    variante: "sauberer-morgen", optionen: { kiFehler: "timeout:1" } },
  { id: "ki-kostenlimit", erwartet: "auswirkung-sichtbar", titel: "Tageslimit des Kostenvertrags ausgeschoepft", ursprung: "probe", art: "pruefstand",
    variante: "sauberer-morgen", optionen: { kiTageslimit: "0.0001" } },
  { id: "morgen-ki-503", titel: "Ein KI-503 in der Lageprüfung wird einmal wiederholt", ursprung: "probe", art: "pruefstand",
    variante: "sauberer-morgen", optionen: { kiFehler: "serverfehler:1:3", kiErwartung: "503-voll" } },
  { id: "morgen-ki-503-teilfassung", titel: "Zwei KI-503 lassen eine abrufbare Teilfassung stehen", ursprung: "probe", art: "pruefstand",
    variante: "sauberer-morgen", optionen: { kiFehler: "serverfehler:2:3", kiErwartung: "503-teil" } },
  { id: "morgen-ki-503-budget", titel: "Ein KI-503 mit unzureichender Reserve lässt eine Teilfassung stehen", ursprung: "probe", art: "pruefstand",
    variante: "sauberer-morgen", optionen: { kiFehler: "serverfehler:1:3", kiTageslimit: "0.30", kiErwartung: "503-budget" } },
  { id: "db-ausfall-nacht", erwartet: "bestanden", titel: "Supabase-API faellt 03:00-04:00 aus, Serverneustart 03:15", ursprung: "probe", art: "pruefstand",
    variante: "sauberer-morgen", optionen: { stoerung: "db-ausfall@03:00+4,neustart@03:15" } },
  { id: "quellenautomatik-berliner-betriebstag-20261226", titel: "Berliner Tagesbeginn startet trotz fertigem UTC-Vortagsplan", ursprung: "vorfall",
    beleg: "https://github.com/ernisch/helmut-pilot/pull/1861", art: "tests",
    tests: ["quellen-automatik-test.js", "quellen-claimplanfenster-test.js"] },
  { id: "rki-lizenz-datensatz-20261226", titel: "OAI-Abstract und Lizenz müssen zum selben RKI-Datensatz gehören", ursprung: "probe",
    beleg: "docs/betrieb/quellen-pruefmatrix-paket-2-20261226.md", art: "tests", tests: ["quellen-fachpublikationen-test.js"] },
  { id: "mandatsstart-offene-fraktion-20261226", titel: "Fehlende Fraktion bleibt nach Speichern und Parteiwechsel offen", ursprung: "probe",
    beleg: "docs/betrieb/mandatsstart-paket-3-20261226.md", art: "tests", tests: ["provision-tenant-test.js", "drei-profile-e2e-test.js"] }
]);

function finde(id) { return SZENARIEN.find(s => s.id === id) || null; }

module.exports = { SZENARIEN, finde };
