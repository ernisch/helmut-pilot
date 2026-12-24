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
| `status` | Einmal täglich, wenn nur bekannte Befunde offen sind: aus der Technikprüfung ab 09:00 Uhr Berlin, aus der Morgenprüfung direkt nach der Frist. |
| `heartbeat` | Einmal täglich ab 09:00 Uhr Berlin, wenn die Technikprüfung ohne Befund ist. |

- **Altbestand:** `auftraege-terminal-offen`, `analyse-ausgang-ungeklaert` und `warteschlange-kritisch` gelten nur mit neuen Zeilen als neu. Maßgeblich sind die Zeitstempel der Zeilen, nicht die Summe. Die Gesamtzahl steht in jeder Nachricht. Kein Eintrag wird geändert, und das Journal nennt weiter alle Befunde.
- **Neue kritische Störung:** Der nächste Prüflauf meldet sie, auch wenn am selben Tag schon ein Alarm kam. Das gilt für neue Fälle eines bekannten Befunds und für eine behobene Störung, die wieder auftritt. Die Technikprüfung läuft halbstündlich, mehrere Fälle dazwischen stehen in einer Nachricht.
- **Klartext:** Jede Zeile nennt den Befund auf Deutsch und dahinter den Code in eckigen Klammern.
- **Keine Wiederholungen:** Jeder Fall wird nur einmal gemeldet, eine anhaltende Störung ebenso. Unkritische Warnungen wie `lease-abgelaufen` melden sich höchstens einmal je Berliner Tag. Ein Ausfall der Morgenausgabe gilt an jedem Tag als neu, eine stehende Quellenlücke nur beim ersten Auftreten.
- **Unlesbarer Zustand:** Er gilt nicht als Behebung. Lassen sich neue Fälle nicht zählen, meldet die Prüfung `neuzaehlung-nicht-lesbar` und holt den Zeitraum später nach.
- **Erster Lauf:** Ohne Merkstand gelten die letzten 24 Stunden als neu, alles Ältere als Altbestand. Diese Grenze bleibt bis zur ersten bestätigten Zustellung stehen.
- **Fehlgeschlagene Zustellung:** Der Merkstand bleibt stehen, der nächste Lauf versucht es erneut. Jede kritische Störung, deren Meldung nicht ankam, wird mit Uhrzeit nachgemeldet, auch wenn sie nicht mehr offen ist. Die Nachmeldung sagt nichts über den heutigen Stand. Was offen ist, steht in derselben Nachricht unter „Neu“ oder „weiter offen“. Vergangene Warnungen ohne kritischen Rang stehen nur im Journal. Geht nur die Antwort des Empfängers verloren, kann eine Nachricht doppelt kommen. Das Journal nennt `alarm-nicht-zugestellt` oder `alarmziel-nicht-eingerichtet`.
- **Exitcode:** Offene Befunde beenden den Dienst weiterhin mit Fehlerstatus, auch wenn sie bekannt sind.
- **Grenze:** Fällt der ganze Server aus, kommt keine Nachricht. Dann fehlt beim Empfänger die tägliche Nachricht. Der Morgenlauf ohne Befund sendet nichts; ob er lief, zeigt nur das Journal. Die Supabase-Metrikprüfung schreibt weiter nur ins Journal.

Inbetriebnahme, jeweils nach Freigabe:

1. Empfänger ist Telegram (Betreiberentscheidung 24.12.2026, ersetzt „bisherigen Empfänger weiter nutzen“). Der Betreiber schreibt seinem Bot `/start`, höchstens 24 Stunden vorher, und gibt den Schlüssel selbst im Terminal ein: `ssh -t <server> 'sudo node /opt/helmut/app/scripts/ops/telegram-einrichten.js'`. Das Programm zeigt den Schlüssel nie, fragt vor dem Eintragen nach und sendet nichts. Die Datei vor der ersten Einrichtung liegt danach als `/etc/helmut/app.env.vor-telegram` (0600), nach bestätigter Zustellung löschen. Sie ist nur für den Rückweg direkt nach dem Einbau gedacht, später nur die Zeile `HELMUT_MONITORING_WEBHOOK_URL` ändern. `ssh <server> 'sudo node -' < scripts/ops/alarmziel-pruefen.js` zeigt danach nur die Art des Empfängers.
2. Prüfen, dass `HELMUT_TESTLAUF_KOMMUNIKATION` nicht auf `gesperrt` steht. `helmut-health-watch-betrieb.timer` und `helmut-health-watch-morgen.timer` anhalten, sonst sendet der nächste Lauf ohne Schritt 3 von selbst. Dann `helmut-health-watch@.service` aus dem geprüften Release installieren, `systemd-analyze verify` und `daemon-reload` ausführen.
3. Nach eigener Freigabe `helmut-health-watch@betrieb.service` nach 09:00 Uhr Berlin einmal starten. Das sendet die erste echte Nachricht; vorher bliebe ein Lauf ohne Befund still. Erst die beim Empfänger angekommene Nachricht belegt die Zustellung. Danach beide Timer wieder starten.

Rückweg: vorherige Dienstdatei wieder einsetzen. Ohne Statusverzeichnis sendet die Prüfung nichts und meldet `alarmstand-pfad-fehlt`.

An Telegram gehen ausschließlich Empfängerkennung und Text der Meldung: feste Befundsätze, Codes und Zahlen, keine Kundennamen oder Inhalte. Andere Empfänger erhalten weiter den vollen technischen Umschlag. Schlüssel bei Verdacht mit `/revoke` bei @BotFather tauschen und Schritt 1 wiederholen.

## Aktivierung und Rückweg

Vor der Aktivierung den geprüften Release und die weiterhin von außen gesperrte private Route bestätigen. Eine private lesende Stichprobe prüft die erlaubten Datenbankwege und den Ressourcenverbrauch. App und Datenbank bleiben in den bestehenden Grenzen. Externen und privaten Alarmnachweis getrennt belegen.

Auf Hetzner die drei geprüften Einheiten helmut-health-watch@.service, helmut-health-watch-betrieb.timer und helmut-health-watch-morgen.timer mit Systemd prüfen und aus dem aktiven Release installieren. Beide Timer aktivieren und ihr nächstes Zeitfenster lesen. Bei einem Rollback auf eine ältere Version ohne den privaten Prüfpfad erst beide Timer deaktivieren. Den externen Takt kann die GitHub-Variable deaktivieren. Die Produktionstimer für Quellen, Lage und Briefing betreffen diese Änderungen nicht. [Systemd-Timer](https://www.freedesktop.org/software/systemd/man/latest/systemd.timer.html)

Die Pflichtsuite health-watch-test.js prüft die Berliner Frist, den gespeicherten Kundenpfad, unbrauchbare und alte Ausgaben, unabhängige Quellenlücken, Sichtbarkeit brauchbarer Teilstände, den Schutz der Route und die begrenzten lesenden Netzpfade.
