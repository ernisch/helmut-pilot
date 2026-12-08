# KI-Nutzungsdaten im Kontospeicher

Stand 08.12.2026. Die Migration `20261208021707` ist auf Supabase Production angewendet.

## Änderung

`helmut_auth_cas_patch_v1` aktualisiert einen einzigen JSONB-Wert. Auch ein Patch
für ein Feld schreibt dessen TOAST-Daten neu. Die Migration ergänzt in
`helmut_store` eigene Spalten für `llmUsage`, `betriebskostenBudget` und die
CAS-Revision. Der erste v2-Patch trennt die Werte atomar. Danach behält PostgreSQL
für unveränderte Spalten deren TOAST-Verweise. Ein Nutzungsupdate ändert weder
den übrigen Block noch das Kostenbuch. Eine Kostenbuchung schreibt das
Nutzungsprotokoll nur mit, wenn sich beide Werte tatsächlich ändern. [PostgreSQL 17 zu TOAST](https://www.postgresql.org/docs/17/storage-toast.html)

Alte und neue, auch disjunkte Feldpatches arbeiten mit einer Revision für die
komplette Zeile. Nach der Trennung verweigert die Datenbank alte Rohschreibpfade.
Die nur für `service_role` lesbare `helmut_auth_store_v2` stellt das vollständige
logische JSON für Betriebsprüfungen bereit und bietet schmale Feldprojektionen
für die App. Nach einem nicht bestätigten Schreibausgang erfolgt kein Rückfall
auf v1. Bestehende Beträge, Zähler, Limits und Buchungsregeln bleiben gültig.

## Synthetische Messung und Abnahme

PostgreSQL 17.12, standardmäßige TOAST-Kompression, identische erzeugte
Kontodokumente mit rund 8,08 MB JSON-Text. Die Werte sind durchschnittliche
WAL-Bytes aus je drei ausgeführten Patches nach der einmaligen Trennung, gemessen
mit `EXPLAIN (ANALYZE, WAL, FORMAT JSON)`. Die Wiederverwendung des restlichen
Blocks wurde zusätzlich anhand seiner unveränderten Daten und der gleichen
logischen Enddaten von v1 und v2 geprüft. [PostgreSQL 17 zu EXPLAIN](https://www.postgresql.org/docs/17/sql-explain.html)

| Patch | WAL v1 | WAL v2 | Rückgang |
| --- | ---: | ---: | ---: |
| Nutzungsverlauf | ca. 8,92 MB | ca. 5,14 MB | 42 % |
| Kostenbuch | ca. 8,92 MB | ca. 1,75 MB | 80 % |

Die erste Trennung erzeugte rund 8,92 MB WAL. Die Zahlen beschreiben den
synthetischen Test. Je nach Inhalt, Komprimierbarkeit und tatsächlich geänderten
Feldern kann Production abweichen. Bei einem Patch beider Teilwerte werden beide
neu geschrieben.

Der PostgreSQL-/PostgREST-Test ist in `scripts/auth-quellen-kern-datenbank-test.js`
integriert. Er prüft SQL-Rollen, den CAS-Schutz, die Rückführung des aktuellen
logischen Bestands und den Antwortverlust nach einem bestätigten v2-Commit. Die
synthetische Buchung am selben Schreibweg prüft Tagesgrenze, Gesamtgrenze und
einmalige Abrechnung mit passender Nutzungsquittung. Ein abgebrochener Aufruf
sowie eine verloren gegangene Antwort auf eine gespeicherte Reservierung halten
die Reserve und sperren eine zweite Reservierung für dieselbe Queue-ID. Der
Provider-Transporttest mit Attrappe deckt zusätzlich eine geänderte Vorgang-ID
bei identischer Queue-ID ab.

## Production-Freigabe und Rückweg

Die PR-Integration installiert keine Datenbankmigration. Vor einer separat
freigegebenen Anwendung auf Supabase Production prüfen, dass der kompatible Code
auf Hetzner und Vercel aktiv ist und keine laufenden geschützten Sonderarbeiten
auf den alten direkten Auth-Lesepfad angewiesen sind. Direkte Betriebsabfragen für
`main-auth`, deren Ergebnis die vollständige Auth-Zeile erfordert, müssen nach der
Trennung die v2-View statt `helmut_store.data` verwenden. Die Migration ändert
weder Umgebungsvariablen noch Cron-Termine oder Kostenlimits.

Das Hinzufügen der Spalten führt keinen Backfill aus. DDL braucht dennoch kurz
eine Tabellensperre. Die Migration bricht nach fünf Sekunden Wartezeit ab.
Nach Anwendung die Funktionen, Grants und die App-Kompatibilität lesend prüfen.
Nach einem regulären, ohnehin vorgesehenen Arbeitsfenster die Revisions- und
Buchungsinvarianten und die Ausführung des neuen RPC lesend kontrollieren.
Keine Lastprobe in Production auslösen.

Der separate SQL-Rückweg führt die aktuellen Teilwerte und die gültige Revision
atomar zurück, bevor er die Spalten entfernt. Danach ist die v1-Semantik wieder
verfügbar. Der Rollback braucht ebenfalls eine eigene Production-Freigabe.

## Production-Nachweis am 08.12.2026

Vercel und der reguläre Hetzner-Worker führten vor Anwendung den kompatiblen
Merge `d2cf2ff2` aus. Die Supabase Management API protokollierte die freigegebene
SQL-Datei als `20261208025549` (`auth_store_hot_columns`). Die Lesekontrolle
bestätigte den Schutz alter Schreibpfade, die Rechte für `service_role` und
fehlende View- und RPC-Rechte der Browserrollen. [Implementierung](https://github.com/ernisch/helmut-pilot/pull/1558)

Die Nachkontrolle im regulären Betrieb belegte einen erfolgreichen v2-Patch.
Nutzungsverlauf und Kostenbuch liegen getrennt. Die sichtbare Revision entspricht
der Zeilenrevision und die geprüfte bestehende Reservierung blieb erhalten.
