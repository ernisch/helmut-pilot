# Supabase Health Watch

Der private Hetzner-Timer liest alle fünf Minuten über HTTPS die Supabase Metrics API. Er verwendet den vorhandenen Projektzugang innerhalb des geschützten Servers. Systemd stellt die vorhandene App-Konfiguration als flüchtiges Credential für einen eigenen dynamischen Benutzer bereit. Das Programm übernimmt ausschließlich den Supabase-Projektzugang. Im Prozess-Environment stehen keine App-Secrets. Der Dienst besitzt keinen Listener. Supabase bevorzugt einen projektbezogenen Management-Token mit der Berechtigung Logs Read only für einen eigenständigen Collector. Weiterleitungen und andere Ziele sind gesperrt. Er setzt keine Datenbankparameter und führt weder SQL-Abfragen noch Modellaufrufe aus. Ein Aufruf nutzt den bereits verfügbaren Metrikdienst des Projekts. [Supabase Metrics API](https://supabase.com/docs/guides/observability/metrics)

Der Dienst speichert genau die letzte Stichprobe unter /var/lib/helmut-health-watch-supabase/letzte-metriken.json. Er protokolliert ausgewählte Zahlen und feste Befundcodes im privaten Systemjournal. Er gibt keine Abfragetexte, Metrik-Labels, Secrets oder Mandatsinformationen aus. Bei fehlenden Pflichtmetriken, abgelaufenen Messintervallen oder zurückgesetzten Zählern ist der betroffene Vergleich als lückenhaft erkennbar. Ein fehlgeschlagener Abruf überschreibt den letzten verwertbaren Messpunkt nicht.

| Signal | Anfangsschwelle |
| --- | --- |
| Verfügbarer physischer Speicher | Unter 15 Prozent des sichtbaren RAM |
| Virtuelle Speicherzusage | Ab 90 Prozent des vom Anbieter berichteten Zusagelimits |
| Swap-Reserve | Unter 10 Prozent freier Swap |
| Tatsächliche Swap-Aktivität | Im Vergleichsintervall zusammen mindestens 2 ein- oder ausgelagerte Seiten je Sekunde |
| Speicherbedingte Prozessabbrüche | Anstieg des OOM-Zählers |
| Datenbankverbindungen | Ab 70 Prozent des Verbindungslimits |
| PgBouncer-Warteschlange | Mindestens ein wartender Client in einer PgBouncer-Stichprobe |
| Transaktionsdauer | Ab 30 Sekunden laut Exporter |
| Temporäre SQL-Auslagerung | Mindestens 32 MiB auf fünf Minuten normiert |
| Mittlere SQL-Laufzeit | Mindestens 250 ms im Intervall bei mindestens 20 erfassten Abfragen |

Swap-Bestand, Paging und Speicherzusage erscheinen getrennt. Belegte Swap-Seiten zeigen, welcher Teil des Swap-Bereichs belegt ist. Ihre Ein- und Auslagerung wird über die Änderung zweier Zähler erfasst. Temporäre SQL-Dateien sind ein eigener Datenbankzähler.

Der Supabase-Exporter liefert die SQL-Laufzeit und die Abfragezahl für das gesamte gemessene System. Zur Zuordnung einzelner schwerer Abfragen dienen lesende, eng begrenzte Abfragen gegen pg_stat_statements anhand von Abfrage-ID, Laufzeit-, Puffer- und Temp-Zählern. pg_stat_activity liefert den aktuellen Verbindungs- und Transaktionskontext. Die Einrichtung setzt weder DB-Kennwörter noch zusätzliche Tokens voraus. Eine laufende Abfragealarmierung je SQL-ID setzt eine gesondert berechtigte Quelle für diese Werte voraus. [PostgreSQL-Statistiken](https://www.postgresql.org/docs/17/monitoring-stats.html) · [pg_stat_statements](https://supabase.com/docs/guides/database/extensions/pg_stat_statements)

## Übernehmen und prüfen

Nach grüner Pflicht-CI und unabhängigem Review die drei Dateien der geprüften Revision aus infra/hetzner übernehmen. health-watch-supabase.js gehört root und liegt unter /usr/local/lib/helmut-health-watch/. Die zwei root-eigenen systemd-Einheiten liegen unter /etc/systemd/system/. Vor Übernahme Quell- und Zielprüfsummen vergleichen. Mit systemd-analyze verify prüfen und den Timer außerhalb des regulären Morgenfensters unter der vorhandenen Rolloutsperre aktivieren. App, Quellenworker, Briefingdienst und Datenbank brauchen dafür keinen Neustart.

Die regulären Befunde lassen sich mit journalctl -t helmut-health-watch-supabase und systemctl list-timers helmut-health-watch-supabase.timer lesen. Warnungen schreibt der Dienst an das private Journal und beendet den einzelnen Prüflauf mit Fehlerstatus. Der nächste Timertermin bleibt geplant. Eine externe Zustellung ist erst nach Nachweis eines eingerichteten, freigegebenen Alarmempfängers als wirksam zu bestätigen.

Zum Rückweg den Timer deaktivieren und den letzten Messpunkt für die Diagnose erhalten. Bereits vorhandene Inhalts- und Verfügbarkeitsprüfungen der allgemeinen Health Watch laufen getrennt.
