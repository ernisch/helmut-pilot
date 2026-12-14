# HELMUT-Datenbank entlasten

Die Änderung ist für eine gesonderte Produktionsfreigabe vorbereitet. Die Abnahme verwendet synthetische Daten auf dem Mac und in der bestehenden GitHub-CI. PostgreSQL und PostgREST bleiben die einzigen Voraussetzungen für die neuen Speicherpfade.

## Wo die REST-Anfragen entstanden

Die Gateway-Logs vom **14.12.2026 Berliner Zeit** enthielten rund **129.500 REST-Anfragen**. Die Mengen stehen für Endpunkte und Filterfamilien. Sie zählen weder einzelne Personen noch die Zahl gleichzeitig aktiver SQL-Anfragen. Eine spätere Abfrage desselben Zeitraums ergab rund 30.200 Store-Lesezugriffe, einschließlich folgender Gruppen.

| Beobachteter Pfad | Anfragen | Zuordnung und Reparatur |
|---|---:|---|
| `helmut_store`, Artikelkontext | 11.987 | Belegsuche zur Anreicherung und Quellenabdeckung. Der normale Sammelleser nutzt jetzt die vorhandene Stapelabfrage je acht Artikel. Belegschlüssel, Prüfkriterien und bereits begrenzte Abdeckungsstapel bleiben wirksam. |
| `helmut_store`, Originalfassungen | 9.258 | Archivierung und Wiederlesen hashgebundener Artikelversionen. Innerhalb eines Persistenzauftrags wird dasselbe bereits bestätigte Archivobjekt wiederverwendet. Jeder neue Auftrag prüft erneut. |
| `helmut_store`, Bundestagstermine und DIP | 2.947 + 1.405 | Produktleser holen jetzt je Gruppe die jüngsten Stände pro Kennung. Der Bundestagsleser prüft den benötigten Teil des aktiven Katalogs über einen verbundenen Abruf. DIP lädt Veröffentlichungszusätze weiterhin nur für belegt passende Vorgänge. |
| `briefings` | 1.487 GETs, davon 830 ID-Sammelabrufe | Verwaltung und Fälligkeitsabgleich lesen die aktuelle Zeile ohne eingebettete Vorgänger. Der Fälligkeitsabgleich lädt eine vorhandene Kette nur, wenn die Quittung sie zur Prüfung braucht, gebunden an den aktuellen Stand und das verbleibende Zeitbudget. |
| `helmut_job_metrics` | 193 | Worker-Vorflug, Laufabschluss, Betriebsmonitor und Statusendpunkt fragen die Queue ab. Der Statusendpunkt und seine Readiness nutzen innerhalb derselben 24-Stunden-Anfrage denselben Datenbankstand. Jeder weitere Aufruf sieht einen neuen SQL-Snapshot. Die Überfälligkeit gruppiert nur offene, bereits fällige Mandatsaufträge. |

Die weitere Last stammt überwiegend aus der Verarbeitung. Anbieterreservierung (12.729), Klassensperren belegen und freigeben (8.952 und 8.869), Aufträge zurückstellen (8.471), Crawl-Quittungen (8.412), Job-GETs (7.885), Outbox-Abschlüsse (7.045), Quellenverbindungen (6.127), Fälligkeits-Claims (6.086), Anbietermeldungen (3.545) und Tagesarbeits-Claims (3.024) sind als eigene Pfade erkennbar. Reservierungs-, Lease-, Abschluss- und Kostenverträge bleiben maßgeblich. Die Gateway-Zählung allein belegt bei diesen Vorgängen keine entbehrliche Ausführung.

## Vorher und nachher im lokalen Prüfstand

PostgreSQL 17.6 mit 512 MiB `shared_buffers` und 5 MiB `work_mem`, PostgREST 12.2.3. Beide Schreibvarianten starteten in eigenen frischen Prozessen mit derselben synthetischen Briefingzeile. PostgreSQL hat beide Schreibvorgänge wirklich bestätigt. Der anschließende GET liest jeweils denselben gespeicherten Stand.

| Messwert | Bisheriger PATCH | RPC mit kleiner Quittung |
|---|---:|---:|
| Temporäre Schreibleistung je Schreibvorgang | 71.483.376 Byte | 0 Byte |
| HTTP-Antwort beim Schreiben | 23.827.821 Byte | 43 Byte |
| Höchster RSS eines PostgreSQL-Prozesses beim Schreiben | 513,1 MiB | 237,7 MiB |
| PostgREST-RSS beim Schreiben | 237,1 MiB | 214,6 MiB |
| WAL je bestätigtem Schreibvorgang | 26.151.952 Byte | 26.151.952 Byte |
| Antwort des anschließenden Sammellesers | 23.827.821 Byte | 785.240 Byte |

Das Messpaar verwendet die endgültige Kurzsicht mit Vorgängermarker. Eine frühere Messung desselben Schreibpfads ergab 512,1 gegen 237,6 MiB PostgreSQL-Prozess-RSS, dieselben Temp-Werte und identisches WAL je Variante. Die speicherrelevante Produktionsabfrage materialisierte Request und vollständige Ergebniszeile. Der neue RPC nimmt ein unbenanntes JSONB-Argument direkt an und liefert die geprüfte Quittung. Die vollständige fachliche Nachfolge samt Historie wird gespeichert. Die RSS-Stichproben messen macOS-Prozesse im isolierten Prüfstand. Der verfügbare RAM des Produktionshosts bleibt eine eigene Messgröße.

Acht Artikel mit je zwei fehlenden Belegarten benötigen lokal zwei Stapelabrufe anstelle von 16 Einzelabrufen. Eine doppelt/inhaltlich identisch beobachtete Originalfassung wurde einmal statt zweimal gelesen. Im DIP-Fall mit zwei neuen Fassungen desselben Vorgangs plus einem zweiten Vorgang genügen ein Abruf der aktuellen Stände und ein Abruf der zugehörigen Verkündungsbelege. Der alte Leser brauchte zusätzlich einen Einzelabruf. Der Bundestagsleser braucht für bis zu fünf berechtigte Wege je einen Katalog- und einen Standabruf, zuvor fünf Katalogabrufe plus je einen Standabruf pro Weg. Alle Beleg- und Rechteprüfungen laufen am Ergebnis weiter.

Der native Rückwegtest vergleicht alle Queue-Kennzahlen mit der bisherigen SQL-Funktion. Er umfasst leere Queue, verschiedene Zeitfenster, abgelaufene Leases, Nur-Titel, Fehlerklassen und dieselben Mandate mit mehrfachen Aufträgen. Die REST-Kennzahl sieht eine gerade bestätigte Statusänderung beim nächsten Aufruf. Bei 40.700 synthetischen Aufträgen mit produktionsnahen Statusanteilen und 5 MiB `work_mem` sank der Zugriff von **11.334 auf 4.453 Shared-Buffer-Blöcke**. Die Laufzeiten der beiden lokalen Stichproben variierten von 102 auf 82 ms und von 290 auf 335 ms. In beiden Vergleichsläufen schrieben die Funktionen keine Temp-Blöcke. Der Produktionsbefund von rund 722 MiB Temp für 1.290 Aufrufe bleibt der Ausgangswert für die spätere Betriebsbeobachtung.

## Freigabe und Rückweg

Die gleichzeitige App- und Worker-Übernahme aus `main` kann Laufzeitcode aktivieren. Der Entwurf bleibt deshalb vor dem Merge, solange die Produktionsfreigabe für diese Migration fehlt.

1. Bei gesonderter Freigabe nur [diese Migration](../../supabase/migrations/20261214235500_speicherentlastung.sql) anwenden und die vier neuen Schnittstellen sowie die Queue-Metrik lesend verifizieren. Die freigegebenen Rollen, den gültigen PostgREST-Schemacache und den vollständigen App-/Worker-Commit prüfen. Der Altcode kann währenddessen weiterarbeiten.
2. Geprüften Laufzeitstand übernehmen. Im regulären Betrieb die IDs der betroffenen SQL-Abfrageformen, REST-Häufigkeit, Temp-Blöcke und WAL als zeitgleiche Differenzen vergleichen. Für die Speicherwirkung RAM und Cache getrennt erfassen und Swap-in/out berücksichtigen. Keine Zusatzläufe allein für die Wirkungsmessung.
3. Bei einem Rückweg zuerst App, Worker und private Briefingdienste auf den vorherigen Release zurückführen. Danach stellt der [SQL-Rückweg](../../supabase/migrations/rollback_20261214235500_speicherentlastung.sql) bei Bedarf die alte Metrik wieder her und entfernt die zusätzlichen Schnittstellen. Bereits geschriebene Briefings und Quittungen bleiben lesbar.

Native Abnahme über [den gezielten PostgreSQL-/PostgREST-Test](../../scripts/speicherentlastung-datenbank-test.js). Der Test weist Rollen, bedingte atomare Schreibquittung unter Konkurrenz, Mandatsgrenzen, gebündelte Lesewege und den Rückweg nach.
