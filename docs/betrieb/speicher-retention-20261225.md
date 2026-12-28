# Dauerhafte Speicher-/Retention-Lösung (25.12.2026)

**Status:** Die Abschnitte 1–10 dokumentieren den Vorbereitungsstand vom 25.12.2026
(Arbeitsbranch `orchestrator/storage-retention/root` auf Basis `0abf5c00`, noch nicht
gemergt/deployt/aktiviert; damals keine produktiven Schreibzugriffe, Migrationen,
Löschungen, Deployments, Modellaufrufe oder Infrastrukturänderungen). **Aktueller
Produktionsstand 28.12.2026:** Die drei SQL-Stufen OP-03, Retention und KO-Abschluss
sind produktiv angewendet und rein lesend abgeglichen; die Schalter bleiben aus
(Abschnitt 11). Die Zahlen aus Production sind die damaligen Aggregate aus
[health-watch-ursachen-20261224.md](health-watch-ursachen-20261224.md)
(DB 958 MiB, WAL 528 MiB, `/data` 325 MiB frei; `gate_shadow_events` 151 T,
davon 127 T älter als 90 Tage; `source_crawl_telemetry` 99 T; `raw_documents`
50 T; `knowledge_objects` 20,8 T; `helmut_jobs` 45,8 T; `helmut_job_outbox`
43,9 T; `helmut_store` 35,3 T, davon `main-rohstand-*` 27,2 T und
`main-quellenfaelligkeit-*` 6,7 T; `briefings` 333). Produktionszugriffe fanden
nicht statt.

## 1 · Ursache und Zielregeln

Die Datenbank wuchs unbegrenzt, weil die bisherige Retention-Matrix nur eine
Empfehlung war, der Trockenlauf standardmäßig nichts löschte und die alte
Löschung per ID-Liste weder vollständig paginierte noch Abhängigkeiten atomar
prüfte. Zusätzlich fehlten Regeln für `helmut_store`-Snapshots, jobbezogene
Quellenquittungen, Artikelinhalte in Reservierungen und Blob-Protokolle.

Verbindliche Zielregeln des Betreibers (25.12.2026), umgesetzt in
`lib/helmut/retention.js` (`DATA_CLASSES`, `RETENTION_FRISTEN`):

| Datenklasse | Ziel | Mechanik |
|---|---:|---|
| Technische Protokolle (`source_crawl_telemetry`, `gate_shadow_events`, `process_runs`, `crawl_runs`) | 30 Tage | Batch-Purge nach Alter; `process_runs` mit `status='running'` nie gelöscht |
| Abgeschlossene technische Aufträge (`helmut_jobs` `erledigt`, Outbox per Cascade) | 14 Tage | `helmut_jobs_bereinigen` mit `FOR UPDATE SKIP LOCKED` und direkter Zielzeilenbedingung (Status `erledigt` + Frist) im DELETE; `wartend`/`laeuft`/`fehlgeschlagen` bleiben |
| Temporäre Zwischenspeicher (`helmut_store` fertige Tagespläne, Bundestag-Teilbelege) | 7 Tage | nur `fertig` bzw. ohne offenen Auftrag der Quelle |
| Rohdokumente/PDF-Inhalte (`raw_documents`) | 30 Tage | nur ohne KO-Link, ohne Bezug in offenem Auftrag, ohne Quellenfassung; Cascade auf Findings |
| Politische Analyse (`knowledge_objects`) | 90 Tage nach **belegtem Abschlusszeitpunkt** | `status='abgeschlossen'` genügt nicht: `abgeschlossen_am` + nichtleerer `abschluss_beleg` (regulärer Abschluss nur mit aktueller Zeit; Rückdatierung nur über ausdrücklichen Korrektur-RPC mit Begründung) sind Pflicht; aktive/pending/failed Vorgänge und Vorgangsfamilien unbegrenzt; geschützte Quellenfassungen, Relationen zu aktiven KOs und Nutzerbindungen (`decisions`, `topic_memory`, `interactions`, `office_outputs`, `matching_results`) sperren; Sperren/Rechecks unmittelbar an Zielzeile und Referenzen |
| Briefings (`briefings`) | 90 Tage | nach `generated_at`/`created_at`; Mandantentrennung bleibt Sache der Aufrufer/RLS |
| Artikelinhalte in Reservierungen (`artikel_inhalt`, `artikel_archiviert_am`) | 30 Tage nach terminalem Abschluss (`fertig`/`aufgegeben`) | Nur Text/Archivzeitpunkt leeren (Zustand/Alter/Inhalt direkt an der Zielzeile im UPDATE geprüft); `verworfene_artikelinhalte`-Fingerabdrücke bleiben dauerhaft als Sperre gegen erneute bezahlte Aufrufe; Zeile/CAS-Zustand bleibt; offen/reserviert/unbekannt unangetastet |
| Quellenbelege (`helmut_store`: Rohstände, DIP/BT-Stände, Quellenpläne, Quellenquittungen, Artikelkontexte) | solange für erhaltene Inhalte erforderlich | Rohstand nie bei `helmut_ko_quellenfassungen`-Referenz oder vorhandenem Rohdokument; DIP/BT nur überholte Stände; BT-Stände mit demselben jüngsten `retrievedAt` (auch widersprüchliche `standHash`-Werte) bleiben gemeinsam; Quellenquittung nur ohne Auftrag und ohne erhaltenes Rohdokument; Artikelkontext nur belegt ohne Rohdokument; negative/Lücken-/Reservierungsbelege bleiben |
| Systemfehler `systemErrors` (Auth-Blob) | 7 Tage | CAS-Mutation, Einträge ohne belastbaren Zeitstempel bleiben |
| Prozessläufe `processRuns` (Auth-Blob) | 30 Tage | CAS-Mutation |
| Kosten-/Nutzungsbelege (`llm_usage`/`llmUsage`) | 365 Tage | Purge nach Alter (`llm_usage`; Auth-`llmUsage` per CAS, Ring max. 5000 bleibt, `testKostenAuftrag` unverändert); **Rechnungen nicht in der DB**, Buchhaltung gesetzlich; rechtliche Einordnung offen |
| Unveränderliche Provenienz (`ko_document_links`, `document_findings`) | folgt Parent | Kaskade; geschützte `helmut_ko_quellenfassungen` sperren die KO-Löschung |

Nicht gelöscht werden aktive Vorgänge, offene/laufende/fehlgeschlagene Aufträge,
benötigte Quellenbelege, geschützte KO-Quellenfassungen, offene/unbekannte
Reservierungen, laufende Prozesszeilen, offene Quellenpläne, Wiederherstellungs-
und Kostenkontrollen. Unbekannte Alt-Testsicherungen (`backup_*`) werden nicht
automatisch angefasst: sie sind nicht Teil des Repo-Schemas; eine Entfernung
braucht zuerst eine lesende Production-Inventur und eine gesonderte Freigabe
inklusive Sicherung.

## 2 · Änderung

- **Neue Migration** `supabase/migrations/20261225120000_speicher_retention.sql`
  (Rollback `rollback_20261225120000_speicher_retention.sql`):
  - `public.crawl_runs` ist optional (Migration `20260720_crawl_runs_relational.sql`
    in Production bewusst nicht angewendet): Fehlt die Tabelle, überspringen
    `helmut_retention_kandidaten`/`helmut_retention_bereinigen` nur diese Klasse
    mit 0 Kandidaten und `RAISE NOTICE`; vorhandene Tabelle wird normal bereinigt,
    alle anderen Fehler bleiben laut.
  - Vier additive Abschluss-Spalten: `abgeschlossen_am`, `abschluss_beleg`,
    `abschluss_korrigiert_am`, `abschluss_korrektur_grund`. Der reguläre,
    belegte Abschluss-RPC `helmut_vorgang_abschliessen(p_vorgang_id, p_beleg,
    p_abgeschlossen_am)` akzeptiert nur die aktuelle Zeit (±5 min Uhrendrift),
    sperrt die Reservierungstabelle atomar gegen parallele Reservierungen,
    sperrt die KO-Zeilen `FOR UPDATE`, ist idempotent (erster Zeitpunkt/Beleg
    bleiben erhalten) und verweigert leeren Beleg, Zukunft, aktive Reservierung
    und nicht verstandene Vorgänge. Rückdatierung ist **ausschließlich** über
    `helmut_vorgang_abschluss_korrigieren(p_vorgang_id, p_beleg,
    p_abgeschlossen_am, p_begruendung)` mit Pflicht-Begründung und
    Korrektur-Auditfeldern zulässig; erreichbar über
    `storage.korrigiereVorgangsabschluss` und
    `POST /api/admin/vorgang-abschluss-korrigieren` (Admin+CSRF+Audit).
    Regulärer Abschluss über `storage.schliesseVorgangAb` /
    `POST /api/admin/vorgang-abschliessen`. Bloßes `status='abgeschlossen'`
    ohne Zeitpunkt/Beleg wird **nicht** bereinigt.
  - `helmut_retention_kandidaten(klasse, jetzt, limit)` (STABLE, rein lesend),
    `helmut_retention_uebersicht(jetzt)`, `helmut_retention_bereinigen(klasse,
    trockenlauf, max_zeilen, jetzt)`.
  - **Standard ist Trockenlauf** (`p_trockenlauf := true`). Ausführung löscht je
    Aufruf höchstens `p_max_zeilen` (Standard 500, hart 1–5000) in EINER
    Transaktion; KOs vor Rohdokumenten vor Rohständen. Eine KO-Familien-/
    Relationskomponente ist eine atomare Einheit und wird nie zerschnitten; die
    letzte Komponente eines Batches darf die Zeilengrenze überschreiten, damit
    auch `max_zeilen=1` oder eine größere Familie fortschreitet. Die
    Rückgabe meldet `kandidaten` (betrachtete/gesperrte Kandidaten) getrennt
    von `geloescht`; 0 gelöscht bei vorhandenen, aber gesperrten/zurückgehaltenen
    Kandidaten wird nicht als „fertig" gewertet. Keine neue Tabelle, kein neuer
    Index, keine Änderung bestehender Spalten (nur additive Abschluss-/
    Korrektur-Spalten).
  - **Konkurrenzsicherung (Ausführung):** globale Advisory-Sperre gegen
    parallele Retention-Läufe; kurze transaktionsgebundene Tabellen-SHARE-Sperren
    auf Ziel-/Schutz-Referenztabellen gegen Phantom-Inserts (z. B. Jobs, Links,
    Reservierungen, Nutzerbindungen); Kandidaten werden in derselben Transaktion
    mit `FOR UPDATE SKIP LOCKED` gesperrt; danach werden Zielzeilenbedingungen
    und Referenzen erneut geprüft und direkt im `DELETE`/`UPDATE` formuliert.
    Quellenfassungen sind für `service_role` bewusst nur SELECT/INSERT-fähig;
    ihr Schutz läuft daher über die FK-belegten `ko_document_links`-Zeilen
    (`FOR UPDATE`, Konflikt mit `FOR KEY SHARE`) plus Recheck statt über eine
    nicht berechtigte Tabellensperre. `lock_timeout=2s` bricht bei langen
    Fremdtransaktionen fail-closed ab (kein Teilzustand).
    `SECURITY INVOKER`, nur `service_role`; `anon`/`authenticated` gesperrt.
  - KOs werden nur gelöscht, wenn der Vorgang ausdrücklich belegt `abgeschlossen`
    (`abgeschlossen_am` + `abschluss_beleg`) und
    vollständig verstanden ist, alle Geschwister desselben Vorgangs ebenfalls
    löschbar sind, keine Relation zu einem behaltenen KO besteht, keine
    Nutzerbindung (`decisions`, `topic_memory`, `interactions`, `office_outputs`,
    `matching_results`) und keine geschützte KO-Quellenfassung existiert. Die
    Kandidatenfunktion bildet Familien-/Relationskomponenten vor dem Limit
    vollständig und gibt nur Komponenten zurück, deren sämtliche Mitglieder
    berechtigt sind.
  - Rohdokumente werden nur gelöscht, wenn sie >30 Tage alt, an KEIN KO
    gebunden und in keinem offenen/laufenden Auftrag referenziert sind.
  - Artikelinhalte: Kandidatenzeile wird `FOR UPDATE SKIP LOCKED` gesperrt;
    das UPDATE prüft `zustand`, Alter und `artikel_inhalt` direkt an der
    Zielzeile erneut, damit eine parallel übernommene aktive Reservierung nicht
    geleert wird; `verworfene_artikelinhalte` bleibt unangetastet.
  - BT-Terminstände: nur Stände mit strikt älterem `retrievedAt` als das Maximum
    ihrer Quelle sind überholt; alle Stände mit dem jüngsten Abrufzeitpunkt
    bleiben gemeinsam erhalten.
  - **Gehärtete `helmut_jobs_bereinigen`:** Die bestehende Funktion erhält
    `lock_timeout=2s`, sperrt Kandidaten weiterhin mit `FOR UPDATE SKIP LOCKED`
    und prüft `status='erledigt'` sowie die Frist direkt im `DELETE` (keine
    ungeprüfte ID-Liste). Der Rollback stellt die frühere Fassung aus
    `20260808_jobqueue_bereinigung.sql` wieder her.
- **Retention-Orchestrator** `lib/helmut/retention-lauf.js`: nutzt die
  gehärtete `helmut_jobs_bereinigen`-RPC für erledigte Aufträge und die neue
  Batch-RPC für alle übrigen Klassen sowie die Auth-Blob-CAS-Bereinigung.
  Trockenlauf `scripts/retention-dryrun.js` ist Standard und fail-closed (kein
  stilles Grün bei fehlender Migration/Verbindung). Ausführung nur mit
  `HELMUT_RETENTION_EXECUTE=on`; Automatik zusätzlich mit
  `HELMUT_RETENTION_AUTO=on` und nur im nächtlichen Berliner Fenster
  **01:30–04:00 Uhr** (nicht in Morgen-/Ausgabefenstern 06:45–07:30). Beide
  Schalter sind standardmäßig AUS. Der Worker ruft die Automatik in der
  bestehenden Schleife höchstens einmal je Berliner Tag auf; das Zeitbudget endet
  am frühesten von 60 Sekunden, 04:00 Uhr Berlin und dem nächsten Quellen-Slot
  (15-Minuten-Raster, 1 s Sicherheitsabstand). Laufende RPCs werden mit dem
  verbleibenden Budget begrenzt; ein Timeout am Budgetende ist ein ehrlicher
  Teil-Stopp und kein Alarm. Fortsetzung ist idempotent; keine neue
    Cron-Zeit und kein neuer Dienst. Der Lauf wertet Kandidaten-/Löschzahlen
    getrennt aus: keine Kandidaten = fertig; 0 gelöscht oder weniger gelöscht
    als betrachtet = nicht fertig (kein stilles 0-Endlosschleifen). Nur ein
    nachweislicher Timeout-/Abbruchfehler
    am erschöpften Budget ist ein geplanter Teil-Stopp; SQL-/Constraint- und
    sonstige Fehler brechen den Lauf sofort ab (keine
  weitere Klasse) und melden über den bestehenden Serverfehler-/Monitoring-
  Webhook-Weg (Telegram), ohne Inhalte oder Rohdaten.
- **`storage.js`:** `loadRetentionMetadata` liest vollständig paginiert
  (fail closed bei Fehler, unerwarteter Antwort oder Seiten-/Deckelgrenze),
  schützt geschützte KO-Quellenfassungen und offene Auftrags-RohIDs; die alte
  ungesicherte ID-Listen-Löschung ist für Altpläne deaktiviert. Neue RPC-Hüllen
  validieren Antworten streng und werfen statt still `[]` zu liefern.
- **Health-Watch** `infra/hetzner/health-watch-supabase.js`: bestehende
  Pflichtmetriken unverändert; optionale Zusatzmetriken für Festplatte/WAL/DB-
  Größe werden getrennt von RAM/Betriebsspeicher ausgewertet. Warnung
  `festplattenauslastung-hoch` ab 70 % des vollsten eingebundenen Volumes
  (Label-Paarung), `wal-hoch` ab 512 MiB WAL. Keine automatische Löschung bei
  Speicherknappheit. Die tatsächlichen Exporter-Namen im Production-Metrikdienst
  sind vor Aktivierung lesend zu prüfen (siehe §7); der Dienst behauptet ohne
  vorliegende Disk-/WAL-Metrik keine bestätigte Überwachung.
- **Bereichsauswahl:** `retention`-Suiten dem Quellenbereich zugeordnet.

## 3 · Lokale Speichermessung (synthetisch, PostgreSQL 17.6)

Werkzeug `scripts/retention-speichermessung.js`; Prüfstand `scripts/retention-pruefstand.js`.
Die Messung unten entstand mit der früheren Matrix (Briefings/KO 30 T, Telemetrie 14 T);
mit der Matrix 90/30 vom 25.12.2026 wurde sie nicht neu gefahren.
Lauf 25.12.2026 16:13–16:15 Uhr Berlin, `HELMUT_MESSUNG_FAKTOR=0.5` (die
Zeilenmengen entsprechen etwa der Hälfte der oben dokumentierten Produktions-
mengen; synthetische Texte sind kleiner als echte Rohdaten, daher ist die
absolute Bytegröße **nicht** auf Production übertragbar; gemessen werden
Verhältnis, Invarianten und Verlauf). `p_trockenlauf=true` über alle Klassen
änderte nichts (DB vorher = nach Trockenlauf 139.685.011 Byte).

| Messwert (Faktor 0,5) | Vor Bereinigung | Nach Bereinigung + VACUUM | Veränderung |
|---|---:|---:|---:|
| Datenbank (Dateigröße) | 133,21 MiB | 130,85 MiB | −2,36 MiB |
| Tabellen (Heap) | 94,47 MiB | 91,66 MiB | −2,81 MiB |
| Indizes | 27,84 MiB | 27,84 MiB | 0,00 MiB |
| TOAST | 0,92 MiB | 1,28 MiB | +0,36 MiB |
| Relationen gesamt (Heap+Index+TOAST) | 123,23 MiB | 120,79 MiB | −2,44 MiB |
| WAL (`pg_wal`, Dateigröße) | 192,00 MiB | 192,00 MiB | 0 (separate WAL-/Checkpoint-Wirkung) |
| Live-Zeilen (`n_live_tup`) | 233.564 | 31.389 | −202.175 (−86,6 %) |
| Tote Zeilen (nach VACUUM) | 0 | 0 | 0 |

Gelöschte/geleerte Zeilen (Summe der aufgeführten Klassen 176.925; die
Live-Differenz 202.175 enthält zusätzlich Kaskaden wie Outbox/Findings/Links
sowie TOAST-/Neuaufbau-Effekte):
erledigte Aufträge 20.000, `gate_shadow_events` 65.000,
`source_crawl_telemetry` 45.000, `raw_documents` 24.000, `helmut_store_rohstand`
13.550, `helmut_store_quellenfaelligkeit` 3.300, `process_runs` 2.500,
`knowledge_objects` 2.000, `crawl_runs` 400, `helmut_store_quellenplan` 250,
`verstehen_artikelinhalte` 250, `llm_usage` 200, `helmut_store_artikelkontext`
200, `helmut_store_dipstand` 150, `briefings` 125. `helmut_store_bt_terminstand`
blieb 0 gelöscht, weil alle synthetischen Stände je Quelle denselben jüngsten
`retrievedAt` tragen und damit als mögliche Konfliktstände gemeinsam geschützt
sind. Wegen des Schutzes blieben z. B. 100 geschützte RO-Hüllen-
Quellenfassungen, offene Aufträge, aktive Vorgänge und unbekannte Reservierungen.
Die Bereinigung über alle Klassen in 1.000er-Batches dauerte 14,0 s; 20.000
erledigte Aufträge wurden über die bestehende Funktion gelöscht.

**Wiederverwendbarkeit:** Nach der Bereinigung + `VACUUM (ANALYZE)` wurden
10.000 neue `gate_shadow_events`-Zeilen eingefügt. Der Heap wuchs um **0 Byte**
(5.169.152 B vor/nach); die Relation wuchs um 638.976 B (Indexseite), während
eine identisch befüllte neue Vergleichstabelle 688.128 B Heap / 1.220.608 B
gesamt belegte. Die freigewordenen Seiten sind also tatsächlich wiederverwendbar;
die Dateigröße sank in diesem Lauf durch `VACUUM (ANALYZE)` leicht (133,21 →
130,85 MiB); stärkere Dateiverkleinerung durch Abschneiden leerer Seiten am
Dateiende ist layoutabhängig. Die stabile Obergrenze auf dem Arbeitsbestand
belegt die 90-Tage-Simulation, nicht der einmalige VACUUM-Effekt.

**90-Tage-Simulation** (gleiche Nutzerzahl; tägliche Synthetik für Technik,
Rohdokumente, KOs, Briefings, Kosten, Queue/Outbox, Quellenpläne, Reservierungs-
inhalte; täglicher Retention-Lauf mit virtuellem `p_jetzt`; periodisches VACUUM
und Checkpoint):

| Tag | DB | Relationen gesamt | Live-Zeilen | Tote Zeilen | WAL |
|---:|---:|---:|---:|---:|---:|
| 0 | 132,00 MiB | 121,93 MiB | 41.389 | 0 | 192,00 MiB |
| 30 | 127,54 MiB | 117,48 MiB | 35.726 | 22 | 192,00 MiB |
| 60 | 128,39 MiB | 118,32 MiB | 36.266 | 0 | 192,00 MiB |
| 90 | 128,17 MiB | 118,10 MiB | 36.754 | 0 | 192,00 MiB |

Nach Tag 30 bleibt die Größe innerhalb ±0,7 % stabil; der leichte Anstieg der
Indizes ist die normale Wiederverwendung/Neuanlage bei fortlaufender Nutzung.
Das belegt die stabile Obergrenze der technischen Bestände bei gleichbleibender
Nutzung. Aktive politische Vorgänge wachsen absichtlich weiter, bis sie
abgeschlossen sind.

**Optionale physische Rückgewinnung:** Ein einmaliges `VACUUM (FULL, ANALYZE)`
(nur lokal gemessen, **nicht** Teil der täglichen Automatik) reduzierte die
DB-Dateigröße von 128,17 MiB auf 35,61 MiB (−72,2 %; Relationen 118,10 MiB →
26,84 MiB) bei identisch 36.754 Live-Zeilen. Das belegt das Potenzial für ein
einmaliges Wartungsfenster gegen den Altbestand; es sperrt Tabellen und
erzeugt zusätzliches WAL und braucht deshalb Sicherung und Freigabe.

## 4 · Lokale Qualitäts- und Integritätsnachweise

Alle Befehle lokal über den vorhandenen Prüfstand/Starter, synthetische Daten,
keine Production-Zugänge, keine bezahlten Modellaufrufe. Keine Vollläufe.

| Prüfung | Ergebnis |
|---|---|
| `scripts/retention-test.js` | 41/41 |
| `scripts/retention-lauf-test.js` (inkl. Worker-Fenster/Slotgrenze, Budget-Timeout, echte Fehler nach Budgetende, Komponenten-Batchgrenze/nicht-fortschritt, CAS-Auth-Logs inkl. `llmUsage`-Grenzen 364/365/366, Alarm) | 43/43 |
| `scripts/retention-metadaten-test.js` (Pagination, fail closed, Altpfad aus, Abschluss-/Korrektur-RPC, Matching-Schutz) | 6/6 |
| `scripts/retention-datenbank-test.js` (echte lokale PostgreSQL, Abschluss-/Korrektur-RPC inkl. Rückdatierungssperre, Schutzinvarianzen inkl. `matching_results`, Grenzen 89/90/91, 29/30/31, 364/365/366, Trockenlauf, Batches, `max_zeilen=1` für Relationspaar und Vorgangsfamilie, Rollback, Idempotenz, Rechte, Mandantentrennung, Schema ohne/mit `crawl_runs`) | 68 PASS / 0 FAIL |
| `scripts/retention-konkurrenz-datenbank-test.js` (vollständiges Schema `schema.sql` + alle Migrationen, echte psql-Mehrsitzungen als `service_role`: Zielzeilen-Updates, parallele Link-/Job-/Reservierungs-/Matching-/Quellenfassungs-Inserts, Status-/Friständerung an `helmut_jobs` während `helmut_jobs_bereinigen`, Abschluss-/Korrektur-RPC, Grenzen 89/90/91, 29/30/31, 364/365/366; CI-Fallback ohne pgvector über jsonb-Stub) | 32 PASS / 0 FAIL |
| `scripts/quellen-retention-integritaet-test.js` | 13/13 |
| `scripts/migrations-organisation-test.js` (neues Paar inkl. Rollback) | 161 PASS / 0 FAIL |
| `scripts/bereichsauswahl-test.js` | 40 PASS / 0 FAIL |
| `scripts/env-inventar-test.js` (`HELMUT_RETENTION_AUTO`/`EXECUTE` dokumentiert) | 38 PASS / 0 FAIL |
| `scripts/health-watch-supabase-test.js` (inkl. 70-%-Disk/WAL) | 8/8 |
| `scripts/hetzner-quellenworker-test.js` | 52 + Worker-Vertrag grün |
| `scripts/health-watch-test.js` | 28/28 |
| `scripts/mandantentrennung-test.js` / `cross-tenant-security-test.js` | 20/20 · 41/41 |
| `scripts/llm-usage-relational-test.js` / `speicher-schutz-test.js` / `werkzeug-lesefehler-test.js` | 44/44 · 31/31 · 43/43 |
| Lokaler Prüfstand `pilot-paketerholung --ki simuliert` (Lage, Radar, Morgenbriefing, Büro, verspätete Pflichtquelle/Artikelauftrag, Teilversorgung) | **BESTANDEN 26/26** am Stand `a2124a88`, 36,5 s, 0 USD, 8 simulierte Modellaufrufe; Beleg `.helmut-lokal/berichte/2026-12-25T15-16-11-441Z-pilot-paketerholung` (lokal, ignoriert) |

**CI-Einbindung:** Beide PostgreSQL-Suiten stehen in der Denylist des Offline-
Runners und laufen als eigener, fail-closed Schritt (`HELMUT_REQUIRE_PG=1`,
isolierter PostgreSQL-Dienst) im bestehenden Required-Check
`Syntax + Offline-Suiten`; ohne erreichbare Datenbank schlagen sie dort fehl
(lokal ohne Datenbank bleiben sie ein ausdrücklich benannter Skip). Der
Vollschemata-Prüfstand wendet Schema/Migrationen unter der Rolle `postgres` an
(legt sie bei Bedarf an), weil mehrere Bestandsmigrationen den Rolleneigentümer
`postgres` prüfen, während der CI-Dienst als Superuser `helmut` verbindet.

Nicht gewertet: `understanding-recovery-test.js` bricht in diesem lokalen
Starter am vorbestehenden Netzschutz-Preload ab, weil der Test absichtlich
Platzhalter-`SUPABASE_*`-Variablen an sein Kindskript gibt; die Änderung
berührt dieses Skript nicht (die Quelltextprüfung bleibt unverändert erfüllt).
Der lokale Prüfstand brauchte für macOS-`sandbox-exec` die vorhandene
Freigabe; der Cluster läuft ausschließlich auf Loopback mit synthetischen Daten.

## 5 · Verschlüsselte Sicherung und Wiederherstellung (lokal geübt)

Mit `scripts/op01-sicherung.js` (AES-256-GCM, kein Klartext-Zwischenfile) auf
einem isolierten lokalen Synthese-Cluster mit privatem Unix-Socket:

- Schlüsselkennung `ba6dfcf8d585b01d` (nur synthetischer Testsitzungsschlüssel,
  nicht im Repo; Ablage im lokalen ignorierten Prüfstand).
- Sicherung vor Bereinigung: SHA-256 `f4af3ccf…f59fb`, Löschdatum 25.03.2027;
  Kopie authentifiziert mit identischem SHA-256; `pruefen` erfolgreich.
- Synthetischer Bestand vorher: 2 KOs, 4 Rohdokumente, 6 Aufträge, 4 Briefings,
  6 `helmut_store`-Zeilen, 2 Reservierungen, 5 Telemetriedatensätze; nach
  Bereinigung: 1 KO, 3 Rohdokumente, 2 Aufträge, 2 Briefings, 3 Store-Zeilen,
  2 Reservierungen (Artikelinhalt des terminalen Falls geleert), 2 Telemetrie-
  datensätze.
- `wiederherstellen` prüfte die verschlüsselte Kopie, importierte sie in einem
  frischen temporären Cluster ohne TCP-Listener und verglich Objekte, Rollen,
  Rechte, Policies und Tabellenbestände: **`wiederhergestellt: true`,
  `tabellenGeprueft: 63`**, Ziel danach entfernt, `wiederfreigabe: false`.
- Die Übung belegt den Rückweg für den synthetischen Stand; der native
  Supabase-Wiederherstellungspunkt und die autorisierte Production-Abnahme
  bleiben ein eigener, offener Nachweis (siehe Runbook).

## 6 · Risiken, Ausnahmen und offene Punkte

1. **Aktive Vorgänge und Quellenbelege bleiben absichtlich unbegrenzt.** Die
   DB-Untergrenze wächst mit fachlich aktiven Vorgängen und geschützten
   Quellenfassungen; erst nach Abschluss (Status `abgeschlossen`, 90 Tage) bzw.
   Wegfall der Referenz greift die Bereinigung.
2. **Altbestand physisch:** Normales VACUUM/Autovacuum macht Platz innerhalb
   der Dateien nutzbar, verkleinert die Supabase-Dateigröße aber nicht. Für die
   dokumentierten 958 MiB und 325 MiB freien `/data`-Speicher ist nach der
   ersten Bereinigung ein einmaliges, freigegebenes Wartungsfenster
   (`VACUUM (FULL)`/vorhandenes `pg_repack` je nach Verfügbarkeit) einzuplanen;
   die lokale Messung zeigt ~72 % physisches Schrumpfungspotenzial. Kein
   automatisches VACUUM FULL.
3. **WAL ist separat:** WAL wächst mit Schreiblast und wird über Checkpoints/
   Recycling begrenzt, nicht durch Zeilenlöschung. Die Production-528 MiB sind
   getrennt zu überwachen; die lokale Dateigröße blieb nach der Bereinigung
   gleich und sank erst über Checkpoints/Recycling. Keine Aussage ohne
   Production-Messung.
4. **Gate-Telemetrie:** `gate_shadow_events` >30 Tage werden gelöscht; der
   Drain-Trend kann alte Ereignisse dann ehrlich als unbewertet führen. Kein
   Produktpfad (Lage/Radar/Briefing/Büro) hängt davon ab.
5. **Reservierungen:** Zeilen bleiben nach dem Leeren der Artikelinhalte
   erhalten (CAS-/Fencing-Schutz, `unbekannt` bleibt gesperrt); die Tabelle
   wächst daher langsam mit terminalen Vorgängen, nicht durch Inhalte.
6. **Blobs:** `main`/`main-p-*` bleiben ring-/größenbegrenzt (Briefings,
   `crawlRuns`); `main-auth` `systemErrors`/`processRuns` werden per CAS nach
   7/30 Tagen bereinigt. `llmUsage` wird 365 Tage per CAS altersbereinigt (Ring bleibt); Rechnungen/Finanzunterlagen
   sind nicht in der DB und müssen außerhalb gesetzlich aufbewahrt werden.
7. **Alt-Testsicherungen** (`backup_*` u. a.): nicht im Repo-Schema; keine
   automatische Löschung. Erst lesende Bestandsaufnahme in Production, dann
   Betreiberentscheidung, Sicherung und gesonderte Entsorgung.
8. **Health-Watch-Disk/WAL-Metriken:** Code ist getestet; die tatsächlichen
   Exporter-Namen im Production-Metrikdienst sind ohne Production-Zugriff nicht
   verifiziert. Vor Aktivierung lesend prüfen; solange keine solchen Metriken
   vorliegen, keine bestätigte Disk-/WAL-Überwachung behaupten. Die bestehenden
   RAM-/Commit-/Swap-/Verbindungsmetriken bleiben unverändert Pflicht.
9. **Kein Production-Trockenlauf in diesem Auftrag:** Die tatsächliche
   Kandidatenmenge und Bytewirkung in Production sind erst nach Freigabe der
   Migration lesend mit `scripts/retention-dryrun.js` zu messen.
10. **Abschluss pflichter Operatoraktion:** Regulär eingelesene Vorgänge bleiben
    aktiv, bis ein belegter Abschluss über `/api/admin/vorgang-abschliessen`
    bzw. `helmut_vorgang_abschliessen` mit aktuellem Zeitpunkt und Beleg gesetzt
    wird. Historische Abschlusszeitpunkte lassen sich nur über das ausdrückliche
    Korrekturverfahren (`/api/admin/vorgang-abschluss-korrigieren` bzw.
    `helmut_vorgang_abschluss_korrigieren`) mit Beleg und Begründung setzen.
    Alte Zeilen mit `status='abgeschlossen'` ohne `abgeschlossen_am`/Beleg
    bleiben bewusst geschützt; der Production-Trockenlauf sollte diese Fälle
    getrennt ausweisen (Belege nachtragen oder bewusst behalten).
11. **Sperrverhalten:** Die Ausführung nimmt kurze Tabellen-SHARE- und
    Zeilensperren mit `lock_timeout=2s`; hält eine lange Fremdtransaktion
    dagegen, bricht der Batch fail-closed ab (keine Teillöschung, nächster Lauf
    setzt idempotent fort) und wird als echter Fehler gemeldet. Nachtfenster
    und Worker-Zeitbudget sind darauf ausgelegt; keine Production-Ausführung
    in diesem Auftrag.

## 7 · Freigabevorschlag für Production (nicht ausgeführt)

**Einschätzung Upgrade:** Ja, ein Supabase-Upgrade ist nach den lokalen
Messungen und den dokumentierten Mengen voraussichtlich **vermeidbar**, ohne
neue Infrastruktur. Die Bereinigung entfernt den überwiegenden Teil der
technischen Altbestände und hält die technischen Klassen danach auf einem
stabilen Niveau; der verbleibende Platzbedarf wird durch aktive Fachdaten
bestimmt. Der Engpass `/data` 958 MiB kann zusätzlich durch ein einmaliges
physisches Aufräumen gesenkt werden. Eine belastbare Restbyte-Prognose braucht
den Production-Trockenlauf; Compute-Wechsel Small→Medium bleibt Rückfallebene
für die unabhängige RAM-Zusage (`Committed_AS`), nicht für dieses
Retention-Design.

**Vorgeschlagener Ablauf (jeweils ausdrücklich freizugeben):**

1. **Unabhängige Abnahme** des PR-Diffs und der lokalen Belege; danach
   getrennte Betreiberfreigabe für Migration `20261225120000_speicher_retention.sql`
   (vier additive Abschluss-/Korrektur-Spalten, Retention-Funktionen,
   Abschluss- und Korrektur-RPC sowie gehärtete `helmut_jobs_bereinigen`;
   die Rollback-Datei entfernt die vier Spalten und Funktionen/RPCs und stellt
   die frühere `helmut_jobs_bereinigen` wieder her). Keine Anwendung in diesem
   Auftrag. Nach Anwendung Rollen/Schemacache und Funktionen lesend prüfen.
2. **Verschlüsselte Sicherung außerhalb der DB** vor jeder Bereinigung:
   vorhandene native Supabase-Sicherung plus verschlüsselte logische Kopie über
   `scripts/op01-sicherung.js` mit getrennt verwahrtem Schlüssel; SHA-256
   authentifizieren, Kopie rücklesen, Löschdatum/Rotation des Runbooks beachten;
   geprüfter Wiederherstellungsweg auf synthetischer Kopie (bereits lokal geübt)
   und ein autorisierter Production-Restore-Nachweis als Vorbedingung.
3. **Vollständiger Trockenlauf:** `scripts/retention-dryrun.js` mit
   Production-Konfiguration (rein lesend) bzw. `helmut_retention_uebersicht()`;
   Kandidatenzahlen je Klasse, Schutzfälle und aktuelle DB-/WAL-/Disk-Größe
   dokumentieren. Keine Ausführung, wenn RPCs/Schema oder Verbindung unklar sind
   (der Lauf bricht dann fail-closed ab). Alte `status='abgeschlossen'`-Zeilen
   ohne `abgeschlossen_am`/Beleg getrennt ausweisen und nur mit Nachweis über
   `/api/admin/vorgang-abschliessen` (aktueller Abschluss) bzw. bei
   historischem Nachweis `/api/admin/vorgang-abschluss-korrigieren`
   (ausdrückliche Korrektur mit Begründung) nachtragen oder bewusst behalten.
4. **Aktivierung im Nachtfenster 01:30–04:00 Berlin**, außerhalb Morgen-/Ausgabe-
   fenster: zuerst nur Code/Migration mit Flags AUS; dann
   `HELMUT_RETENTION_EXECUTE=on` und (für den Worker) `HELMUT_RETENTION_AUTO=on`
   als geschützte Betreiber-Env setzen. Der Worker arbeitet in 500er-Batches,
   max. 60 s je Tick, fortsetzbar und idempotent, und sendet bei Fehlern eine
   bestehende Serverfehler-/Telegram-Meldung. Keine Cron-Zeit ändern.
5. **Wirkungsnachweis (rein lesend):** nach dem ersten vollständigen Lauf
   gelöschte/verbliebene Zahlen aus dem Worker-Journal, `pg_database_size`,
   Tabellen-/Index-/TOAST-/WAL-Größen getrennt, `/data`-Auslastung,
   Health-Watch-Status, offene/wartende Aufträge, aktive Vorgänge und
   Quellenbelege stichprobenartig prüfen; Lage/Radar/Briefing/Büro-Smoke.
   Warnschwelle Festplatte 70 %, WAL 512 MiB; keine automatische Löschung bei
   Knappheit.
6. **Optional einmalig physisch zurückgewinnen:** nach sauberer Bereinigung und
   Sicherung in einem freigegebenen Wartungsfenster `VACUUM (FULL)`/`pg_repack`
   für die größten Tabellen (`raw_documents`, `helmut_store`, `gate_shadow_events`,
   `source_crawl_telemetry`, `helmut_jobs`/Outbox) mit vorheriger
   Sperr-/Wirkungsanzeige; erwartet lokal ~72 % Schrumpfung, kann WAL-Spitze und
   kurze Tabellensperren erzeugen. Alternativ freigegebenen Platz durch
   Wiederverwendung akzeptieren; Auto-Retention schreibt weiter in freie Seiten.
7. **Rückweg:** sofort `HELMUT_RETENTION_AUTO=off` und
   `HELMUT_RETENTION_EXECUTE=off` (stoppt jede weitere automatische Löschung),
   bei Bedarf Code-Rückweg auf den vorherigen Release und SQL-Rollback
   (`rollback_20261225120000_speicher_retention.sql`; entfernt die vier
   Abschluss-/Korrektur-Spalten, Retention-Funktionen sowie Abschluss- und
   Korrektur-RPC und stellt die frühere `helmut_jobs_bereinigen` wieder her).
   Bereits bereinigte Daten sind nur aus der zuvor authentifizierten
   verschlüsselten Sicherung wiederherstellbar; deshalb Sicherung + verifizierter
   Restore vor Schritt 4 Pflicht. Keine Änderung an `main`, kein Merge, kein
   Deployment, keine Aktivierung in diesem Auftrag.


## 8 · Aktivierungsstand 25.12.2026 (vor DB-Änderung gestoppt)

**Codestand und Übernahme (erledigt):**

- PR [#1848](https://github.com/ernisch/helmut-pilot/pull/1848) exakt an Kopf
  `8ce41b9f2fa44df240db7c4839d62e01af64a768` gemergt (Merge `2aa9297a`, 25.12.
  17:11:33 Uhr Berlin); beide Pflichtchecks am PR-Kopf grün, MERGEABLE/CLEAN,
  ausdrückliche Betreiberfreigabe per Auftrag.
- Der unmittelbar folgende main-Push-Lauf zu `2aa9297a` scheiterte extern am
  ECR-/Docker-Registry-Rate-Limit im Morgen-Job (Browser grün, Syntax dadurch
  blockiert). Doku-Übergabe [#1849](https://github.com/ernisch/helmut-pilot/pull/1849)
  an `0990968b` gemergt (`5bc076c7`); der main-Push-Lauf `51813530661` zu
  `5bc076c7` war vollständig grün (Browser, Morgen, Syntax).
- Reguläre Hetzner-Übernahme 17:25 Uhr Berlin: App und Worker aktiv auf
  `5bc076c75ad528d9d62851f6fe771753654d244d` (Worker 17:25:37 Uhr bestätigt,
  öffentliche Shell `?v=5bc076c75ad528d9d62851f6fe771753654d244d`); Website
  unverändert `6ec76fef6fcb6e993e47f02467d90ca671e937b9` (keine Website-Änderung),
  App-Rückweg `0abf5c00`. Keine Cron-/Budget-/Secret-Änderung.

**Stopp vor Backup/Migration (offen):**

- In der ausführenden Sitzung ist kein vorhandener Supabase-DDL-,
  Management-API- oder DB-Zugang verfügbar: kein Supabase-Connector, kein
  Access-Token, keine DB-URL; `/etc/helmut/worker.env` und `app.env` enthalten
  nur `SUPABASE_URL` und `SUPABASE_SERVICE_ROLE_KEY` (keine DDL-Fähigkeit);
  `scripts/op01-sicherung.js` benötigt einen lokalen PostgreSQL-Unix-Socket-
  Cluster und ist kein Remote-Dump-Werkzeug.
- Deshalb wurden **keine** native Supabase-Sicherung, **keine** verschlüsselte
  logische Kopie, **kein** Restore-Nachweis, **keine** Migration, **kein**
  Trockenlauf und **keine** Flags ausgeführt. `/etc/helmut/worker.env` enthält
  weiterhin weder `HELMUT_RETENTION_AUTO` noch `HELMUT_RETENTION_EXECUTE`;
  keine Produktionsdaten wurden gelöscht oder geändert. Kein Partial Change.
- **Exakte SQL-Übergabe an den Betreiber** (Basis `main` `5bc076c7`):
  - `supabase/migrations/20261225120000_speicher_retention.sql`
    SHA-256 `1bc92545d5efd0e59c31b78bd6bdd59b569233fedbea0547bb7da4b860804645`
  - `supabase/migrations/rollback_20261225120000_speicher_retention.sql`
    SHA-256 `297983254fbb58dadedf18620cdd66909831d98cded662f2ceceef02c9fc2c14`
  - Reihenfolge: zuerst native Supabase-Sicherung + verschlüsselte logische
    Kopie mit getrennt verwahrtem Schlüssel, SHA-256/Rücklesen und autorisierter
    Restore-Nachweis; danach ausschließlich die Vorwärtsmigration über den
    vorhandenen Supabase-SQL-/Migrationsweg anwenden; anschließend lesend
    prüfen (vier Spalten an `knowledge_objects`, fünf Funktionen ohne
    `SECURITY DEFINER` und nur für `service_role` ausführbar, Schemacache
    `NOTIFY pgrst, 'reload schema'`), Production-Trockenlauf
    (`scripts/retention-dryrun.js` bzw. `helmut_retention_uebersicht()`) messen
    und dokumentieren; erst dann im Nachtfenster 01:30–04:00 Berlin beide Flags
    in `/etc/helmut/worker.env` setzen und den Worker regulär neu erzeugen.
  - Kontrollabfragen nach Anwendung (rein lesend):
    `select column_name from information_schema.columns where table_schema='public' and table_name='knowledge_objects' and column_name in ('abgeschlossen_am','abschluss_beleg','abschluss_korrigiert_am','abschluss_korrektur_grund') order by 1;`
    `select proname, prosecdef from pg_proc where pronamespace='public'::regnamespace and proname in ('helmut_retention_kandidaten','helmut_retention_uebersicht','helmut_retention_bereinigen','helmut_vorgang_abschliessen','helmut_vorgang_abschluss_korrigieren') order by 1;`
    `select * from public.helmut_retention_uebersicht();`
- **Nächster konkreter Schritt:** Betreiber stellt den vorhandenen
  Supabase-SQL-/Backup-Zugang bereit oder führt Sicherung und Migration über
  SQL-Editor/Backup-Dashboard aus; danach Rollen/Schemacache/Funktionen prüfen,
  Trockenlauf messen, Flags im Worker setzen und Wirkung im nächsten Nachtlauf
  belegen.

## 9 · Fristenkorrektur 25.12.2026 und Wissensobjekt-Wachstum (lesend)

Fristen: Telemetrie 30 T (`source_crawl_telemetry`, `gate_shadow_events`, `crawl_runs`, `process_runs`, Auth `processRuns`), Briefings 90 T, `knowledge_objects` 90 T nach belegtem Abschluss, Rohdokumente/Artikelinhalte 30 T, Aufträge 14 T, Zwischenspeicher/Fehler 7 T, Kosten 365 T. Migration `20261225120000_speicher_retention.sql` (Vorbereitungsstand 25.12.; produktiv angewendet am 27.12., siehe Abschnitt 11) SHA-256 `1bc92545…4645`, Rollback unverändert `29798325…2c14`. Lokal grün: retention 41/41, Lauf 43/43, Metadaten 6/6, DB 69/0, Konkurrenz 32/0 (Grenzen 89/90/91, 29/30/31, 364/365/366, Schema ohne `crawl_runs`), Integrität 13/13, Migrationen 161/0, Bereichsauswahl 40/0.

Production rein lesend 25.12.2026 23:10 Berlin (vor dem Rollout): 20.831 KOs, **0 `abgeschlossen`**, 12.952 `pending` (nicht abschließbar), 7.877 `complete`; Migration/Spalten/RPC fehlten damals, kein UI-Aufrufer. DB 948 MB; KOs 80 MB (2.175 in 30 T, 17.387 >90 T, 1.089 Bindungen), `helmut_store` 111 MB, Briefings 69 MB/340, `raw_documents` 63 MB. **Antwort: ja, ohne Betreiberentscheidung wächst der KO-Bestand unbegrenzt** — 90 T greifen erst nach belegtem Abschluss; mit Abschlüssen schrumpfen nur verstandene, ungebundene KOs (Altbestand nur per Korrektur). Auth-`llmUsage` wird 365 T per CAS altersbereinigt (Ring 5.000, Production 0; 364/365/366 getestet). **Offen:** KO-Abschlussprozess/UI + nie verstandene/Alte; Freigabe der Automatik; ggf. physische Kompaktierung.

## 10 · Automatischer belegter KO-Abschluss (25.12.2026, lokal, nicht aktiv)

Ziel: langfristig ohne manuelle redaktionelle Pflege, aber **kein Abschluss allein wegen Alters**. Additive Migration `20261225235500_ko_automatischer_abschluss.sql` (setzt `20261225120000_speicher_retention.sql` und `helmut_quellenfassung_json` voraus; Rollback daneben; **am 28.12. produktiv angewendet, siehe Abschnitt 11**), Worker-Lauf `lib/helmut/ko-abschluss-lauf.js` (Worker-Hook, Default AUS über `HELMUT_KO_ABSCHLUSS_AUTO`, Nachtfenster 01:30–04:00 Berlin, max. 4×25 Vorgangsfamilien und 60 s je Tick, fortsetzbar), Storage-Wrapper fail closed, RPC `helmut_ko_automatisch_abschliessen(p_trockenlauf=true, p_max_vorgaenge=25, p_store_id='main')`.

**Kriterien (alle Pflicht, Familie = alle KOs mit derselben `vorgang_id`):** vollständig verstanden (`understanding_status='complete'`, Status `neu/update/beobachtung`, nicht `pending/ausgeschlossen/abgeschlossen`), keine offene/unbekannte Verstehens-Reservierung, keine offenen/laufenden/fehlgeschlagenen `helmut_jobs` mit Bezug zu Vorgang/KO/Rohdokument, keine Relation zu KOs außerhalb der Familie, keine Nutzerbindung (`decisions`, `topic_memory`, `interactions`, `office_outputs`, `matching_results`), keine `helmut_ko_quellenfassungen`, keine Frist und keine früheren Abschluss-/Korrekturfelder. Positiver Beleg: **jedes** DIP-Dokument ist `source_id='dip'` mit gültigem, an `raw_documents` gebundenem `helmutDipQuellfelder`-Schema samt exaktem V2-Hash und `vorgangsbezug`-Daten; **jedes** KO der Familie hat mindestens einen gültigen DIP-Bezug; der jüngste Präfixtreffer wird vor der Schlüsselprüfung gewählt und Länge/Suffix/Hash erst am gewählten Stand geprüft; jeder Vorgangstyp eines Dokumentbezugs muss zum gewählten DIP-Stand passen; optionale Dokumentdaten dürfen kanonisches JSON-null sein; **jeder** referenzierte DIP-Vorgang hat den neuesten gültigen, hashgebundenen Stand im `helmut_store` mit amtlichem Endbeleg: gültige BGBl-Verkündung (WP21-Gesetzgebung), `beratungsstand` exakt `Verkündet`/`Abgeschlossen` oder `Beantwortet` nur bei `Kleine Anfrage`. Fehlender/unklarer/kaputter/fremder Beleg, Nicht-DIP-KOs, `pending`/`failed`, fremder Store oder abweichende DIP-Stände führen fail closed zum Nicht-Abschluss.

**Wirkung/Audit:** `status='abgeschlossen'`, `abgeschlossen_am=now()` (keine automatische Rückdatierung), deterministischer `abschluss_beleg` (`automatik:dip-amtlich-v1|vorgang=…;beleg=<standhash>;gelesen=…;grund=…`) und `abschluss_automatik='dip-amtlich-endbeleg-v1'`; CAS/Advisory-Sperre + Tabellen-SHARE-Sperren + Quellenfassungs-Advisory-Lock (Insert-Trigger, keine Rechteausweitung auf die append-only Tabelle; einheitliche Sperrreihenfolge: alle drei Quellenfassungs-Schreiber (`helmut_ko_quellen_verknuepfe`, `helmut_verstehen_speichere_mit_direktfassung`, `helmut_verstehen_speichere_mit_breg_fassung`) nehmen die Shared-Sperre direkt als erste Anweisung vor jeder Tabellen-/Zeilensperre, der Automatiklauf die exklusive Sperre zuerst; keine ungesperrten Zwischenfunktionen) + Familien-Update mit Recheck (inkl. Quellenfassung) und Rollback bei Abweichung; idempotent, keine Doppelabschlüsse. Bestehende Admin-RPCs (`helmut_vorgang_abschliessen`/`helmut_vorgang_abschluss_korrigieren`) bleiben unverändert; manueller Abschluss setzt kein Automatikfeld, Rückdatierung bleibt ausdrücklich der Korrektur vorbehalten. Retention-Schutzregeln werden nicht gelockert: von einem Abschlussbeleg per `beleg=<standhash>` referenzierte DIP-Basisstände und Verkündungszusätze bleiben erhalten, solange das zugehörige KO besteht. Lokal grün: `ko-abschluss-test.js` 24/24, `ko-abschluss-datenbank-test.js` 28/0 (vollständiges Schema/Schutzfälle/Idempotenz/Batches/Atomarität/Nebenläufigkeit inkl. realen Fassungs-Schreibern inkl. BReg/Rollback/Rechte), Retention-DB 69/0, Retention-Konkurrenz 32/0, Migrationen 164/0.

**Offen (Betreiberentscheidung, nichts Unsicheres erfunden):** Für Nicht-DIP-KOs, nie verstandene/`pending`/`failed` KOs und weitere DIP-`beratungsstand`-Werte gibt es keinen objektiven Endbeleg; sie bleiben bewusst unangetastet. Eine spätere Freigabe/Ausweitung (z. B. dokumentierter Quiescence-Katalog oder weitere amtliche Endstatus) braucht Betreiberentscheidung. Aktivierung der Migration und des Flags ist nicht Teil dieses Auftrags.

## 11 · Produktionsstand 28.12.2026 (drei SQL-Stufen, Schalter aus)

Die Abschnitte 8–10 halten den Vorbereitungsstand vom 25.12.2026 fest. Für den
hier dokumentierten Produktionsstand am 28.12.2026, 00:05:26 Uhr Berlin wurden
die drei Vorwärtsmigrationen vom geprüften SQL-Stand
`42c16e2b066b09d54b40810a30e7a0a476b2a61a` einzeln angewendet und jeweils rein
lesend abgeglichen. Der Commit bezeichnet die damals eingespielten SQL-Dateien.
Ausgangspunkt war die AES-256-Sicherung vom 27.12.2026, 23:35:20 Uhr Berlin.
Isolierter Kaltstart: 59/59; Guards und 8 Legacy-Segmente bestätigt.

| Stufe | Zeit (Berlin) | Stand und Read-only-Abgleich | Verifizierter Rückweg |
| --- | --- | --- | --- |
| OP-03 | 27.12.2026 23:37:17 | `20261212103000_op03_authz.sql` angewendet und read-only abgeglichen. | `rollback_20261212103000_op03_authz.sql`; Up/Down und Kaltstart mit geschlossenen Kundenwegen lokal verifiziert. Der Rückweg sperrt `active`/`pending` Konten absichtlich (`suspended`, Revision+1); keine Kundenfreigabe. |
| Retention | 27.12.2026 23:50:25 | `20261225120000_speicher_retention.sql` angewendet und read-only abgeglichen: 10/10 Klassen bestätigt; optionale Tabelle `crawl_runs` fehlt; DIP-Schutz bestätigt; keine fachliche DML. | `rollback_20261225120000_speicher_retention.sql`; entfernt die vier Abschluss-/Korrekturspalten, Retention-Funktionen und Abschluss-/Korrektur-RPC und stellt die frühere `helmut_jobs_bereinigen` wieder her. Lokal verifiziert. Der Schema-Rückweg stellt gelöschte Daten nicht wieder her. |
| KO-Abschluss | 28.12.2026 00:05:26 | `20261225235500_ko_automatischer_abschluss.sql` angewendet und read-only abgeglichen: 19/19 Bestandszahlen bestätigt; 0 fachliche DML; Abschlussfunktion nicht ausgeführt. | `rollback_20261225235500_ko_automatischer_abschluss.sql`; Rückwegreihenfolge strikt KO → Retention → OP-03 (lokal verifiziert); ein Retention-Rückweg vor KO-Rückweg hinterlässt Waisen und ist unzulässig. |

**Betriebsstand zum dokumentierten Abgleich:** App und Worker liefen auf
`eae46f32`. Regulärer Quellenlauf 00:00:04–00:01:14 Uhr Berlin: 2/0/0. Vier
Hetzner-Schalter aus; keine neuen Login-, Konten-, Pilot-, Bereinigungs- oder
KO-Aktivierungen. Vor einem Rückweg sind die Schalter auszuschalten. Nach einer
späteren Löschung können aus der genannten Sicherung nur Daten wiederhergestellt
werden, die sie zum Sicherungszeitpunkt tatsächlich enthielt.

**Weiterhin offene Kundenfreigaben (unverändert):** Kein realer Kundenfall oder
zahlender Vertragspartner belegt. Offen bleiben die Freigabe eines konkreten
ersten Mandats mit amtlichen Partei-/Fraktionsbelegen, reale Aufnahme und
Testadresse, Login/Reset/Widerruf mit echten Konten, Rechtsgrundlagen/Art. 9,
DSFA/DSB/AVV-Abgleich sowie reale Kundenausgabe und Versand (einschließlich
sieben echter guter Ausgabetage). Dieser Stand erteilt keine Kunden-, Konto-,
Login-, Pilot-, Bereinigungs- oder KO-Freigabe. Ein späterer PR-Kopf, Merge
oder Release ist separat zu belegen.
