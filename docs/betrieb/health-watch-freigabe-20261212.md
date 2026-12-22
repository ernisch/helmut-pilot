# Unabhängige Betriebsüberwachung mit Health Watch

## Pfade und Befunde

Der externe GitHub-Workflow prüft im öffentlichen Repository nur App-Shell und Bereitschaft. Er benötigt keine Zugangsdaten, lädt keine Artefakte hoch und ruft die private Monitorroute nie auf. Die Aktivierung benötigt auf main die Variable HELMUT_HEALTH_WATCH_ACTIVE=1 und die bekannte öffentliche App-Herkunft in HELMUT_PROD_URL. Der vorgesehene Takt ist jede halbe Stunde. GitHub kann Zeitpläne verzögern. Fehlgeschlagene Läufe sind im Actions-Verlauf sichtbar. Benachrichtigungseinstellungen und Empfang sind separat zu quittieren. [GitHub-Zeitpläne](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) · [GitHub-Abrechnung](https://docs.github.com/en/billing/concepts/product-billing/github-actions)

Die geschützte Hetzner-Prüfung läuft direkt im bestehenden App-Release ohne Listener. Systemd plant die technische Probe um Minute 12 und 42 sowie die Morgenprobe um 07:36 und 08:36 Uhr Berlin. Die Dienste haben eine feste Laufzeitgrenze. Nur Leseabfragen an die konfigurierte Datenbank sowie drei bestehende lesende Kennzahlen-RPCs sind erlaubt. Weiterleitungen, fremde Hosts und mutierende RPCs sind gesperrt. Schlüssel für Modellaufrufe und den geschützten Cronpfad werden aus der Prozessumgebung entfernt.

Der technische Lauf prüft Warteschlange, Leases, terminal offene Aufträge, unklare Analyseausgänge, Quellenquittungen, getrennte Pipelinequittungen und die jüngsten Serverfehler. Der Morgenlauf liest pro aktivem Mandat das Paket aus dem regulären gespeicherten Kundenpfad und die fällige Quellenversorgung. Er prüft sichtbar gespeicherten Tagesauftrag oder erklärten Leer-/Teilstand, belegte Lageabsätze und Karten, Radarstatus und öffnende Radarlinks. Auch eine grüne Prozessquittung kann einen fehlerhaften Kundenstand nicht verdecken. Eine nach der Frist nachgewiesene aktuelle Fassung allein belegt keine verspätete erste Ausgabe. Echte redaktionelle Qualität bleibt eine gesonderte Abnahme.

Das Journal enthält nur feste Befundcodes. Privater Status, Quellen, Mandate, Inhalte und Zugangsdaten bleiben geschützt. Der Monitor löst keine Wiederholung aus. Für sichere Wiederaufnahme gelten die vorhandenen regulären Slots, die Leases, die Quittungen sowie die Sperren bei unklarem Schreib- oder Modellausgang.

## Alarmzustellung

Beide Hetzner-Prüfungen nutzen den vorhandenen Webhook `HELMUT_MONITORING_WEBHOOK_URL`. Es gibt keine neue Einheit, keine Migration und keinen Schreibzugriff auf die Datenbank. Der Merkstand liegt je Prüfmodus unter `/var/lib/helmut-health-watch`.

| Nachricht | Wann |
| --- | --- |
| `alarm` | Ein Befund ist neu, oder ein Befund mit Altbestand hat neue Fälle seit der letzten zugestellten Nachricht. |
| `status` | Einmal täglich ab 09:00 Uhr Berlin aus der Technikprüfung, wenn nur bekannte Befunde offen sind. |
| `heartbeat` | Einmal täglich ab 09:00 Uhr Berlin, wenn die Technikprüfung ohne Befund ist. |

- **Altbestand:** `auftraege-terminal-offen`, `analyse-ausgang-ungeklaert` und `warteschlange-kritisch` gelten nur mit neuen Zeilen als neu. Maßgeblich sind die Zeitstempel der Zeilen, nicht die Summe. Die Gesamtzahl steht in jeder Nachricht. Kein Eintrag wird geändert, und das Journal nennt weiter alle Befunde.
- **Wiederholungen:** Derselbe Befund löst höchstens einen Alarm je Berliner Tag aus. Weitere Fälle am selben Tag zählen in die nächste Nachricht. Ein Ausfall der Morgenausgabe gilt an jedem Tag als neu, eine stehende Quellenlücke nur beim ersten Auftreten.
- **Erster Lauf:** Ohne Merkstand gelten die letzten 24 Stunden als neu, alles Ältere als Altbestand.
- **Fehlgeschlagene Zustellung:** Der Merkstand bleibt stehen, der nächste Lauf versucht es erneut. Das Journal nennt `alarm-nicht-zugestellt` oder `alarmziel-nicht-eingerichtet`.
- **Exitcode:** Offene Befunde beenden den Dienst weiterhin mit Fehlerstatus, auch wenn sie bekannt sind.
- **Grenze:** Fällt der ganze Server aus, kommt keine Nachricht. Dann fehlt beim Empfänger die tägliche Nachricht. Die Supabase-Metrikprüfung schreibt weiter nur ins Journal.

Inbetriebnahme, jeweils nach Freigabe:

1. Webhook-Empfänger festlegen und `HELMUT_MONITORING_WEBHOOK_URL` in `/etc/helmut/app.env` setzen.
2. `helmut-health-watch@.service` aus dem geprüften Release installieren, `systemd-analyze verify` und `daemon-reload` ausführen.
3. `helmut-health-watch@betrieb.service` einmal starten. Erst die beim Empfänger angekommene Nachricht belegt die Zustellung.

Rückweg: vorherige Dienstdatei wieder einsetzen. Ohne Statusverzeichnis sendet die Prüfung nichts und meldet `alarmstand-pfad-fehlt`.

## Aktivierung und Rückweg

Vor der Aktivierung den geprüften Release und die weiterhin von außen gesperrte private Route bestätigen. Eine private lesende Stichprobe prüft die erlaubten Datenbankwege und den Ressourcenverbrauch. App und Datenbank bleiben in den bestehenden Grenzen. Externen und privaten Alarmnachweis getrennt belegen.

Auf Hetzner die drei geprüften Einheiten helmut-health-watch@.service, helmut-health-watch-betrieb.timer und helmut-health-watch-morgen.timer mit Systemd prüfen und aus dem aktiven Release installieren. Beide Timer aktivieren und ihr nächstes Zeitfenster lesen. Bei einem Rollback auf eine ältere Version ohne den privaten Prüfpfad erst beide Timer deaktivieren. Den externen Takt kann die GitHub-Variable deaktivieren. Die Produktionstimer für Quellen, Lage und Briefing betreffen diese Änderungen nicht. [Systemd-Timer](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html)

Die Pflichtsuite health-watch-test.js prüft die Berliner Frist, den gespeicherten Kundenpfad, unbrauchbare und alte Ausgaben, unabhängige Quellenlücken, Sichtbarkeit brauchbarer Teilstände, den Schutz der Route und die begrenzten lesenden Netzpfade.
