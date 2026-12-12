# Unabhängige Betriebsüberwachung mit Health Watch

12.12.2026 · [Abschnitt E in #1635](https://github.com/ernisch/helmut-pilot/issues/1635). Lokal vorbereitet. Der vorhandene GitHub-Workflow enthält weder einen aktiven Zeitplan noch einen manuellen Produktionsjob. Der manuelle Job führt ausschließlich die synthetischen Gegenproben auf Loopback aus.

## Beobachtung und Alarm

| Vorgesehener Takt in Berliner Zeit | Belege und Alarmauslöser |
| --- | --- |
| Jede halbe Stunde um Minute 11 und 41 | GET der öffentlichen App-Shell prüft HELMUT-Markup, GET `/api/release/public` die App-Bereitschaft. Nichterreichbarkeit, ungültige Antworten und fehlende Bereitschaft werden sichtbar. Der geschützte Monitor liest den aktuellen Queue-Zustand, abgelaufene Leases, terminal offene Aufträge, unbekannte Analyseausgänge, den jüngsten Quellen-/Pipelinelauf und Serverfehler der letzten Stunde. Eine fehlende oder unlesbare Quelle dieser Messung ergibt einen unbestimmten Befund. |
| Täglich 07:36 und 08:36 Uhr | Zusätzlich prüft der Monitor je aktivem Mandat das heutige Paket im bestehenden Kundenleser und seine gespeicherte Freigabequittung. Fehlende Ausgabe, eine erst nach 07:30 belegte Fassung, unlesbarer Nachweis und Teilfassung bleiben unterscheidbar. Eine spätere Fassung allein beweist keine verspätete erste Ausgabe. Der vorhandene Quellenleser bewertet die zum Redaktionsschluss um 06:45 Uhr fälligen Pflichtabrufe und Artikelaufträge getrennt vom Paket, einschließlich bestätigter Nachlieferung. |

Fehlgeschlagene Läufe sollen über die vorhandenen Actions-Benachrichtigungen eingehen. Der Alarmweg für App-Ausfälle ist damit vom App- und Worker-Prozess entkoppelt. Der Empfang hängt vom Zeitplan-Actor und dessen Benachrichtigungseinstellungen ab. Der Prüfer fordert ausschließlich die drei festen HTTPS-GET-Ziele an, verweigert Weiterleitungen und sendet den vorhandenen Cron-Bearer nur an `/api/cron/betriebsmonitor`. Die Route antwortet vor dem Kontovorlauf und liefert eine feste Liste technischer Befunde. Workflow und Alarm enthalten keine Mandatskennungen, Texte, Quellen-URLs, Rohfehler oder Schlüssel. Es gibt keinen Wiederanlauf, Quellenslot, KI-Aufruf oder reparierenden Request. [GitHub-Benachrichtigungen](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs)

Der Takt ist eine Planungsschwelle. GitHub kann geplante Läufe verzögern. Letzte erfolgreiche Ausführung und Alarmempfang gehören in die regelmäßige Betreiberkontrolle. Die vorbereitete Integration prüft die bestehende Produktionsherkunft. Eine spätere Hetzner-Direkt-App braucht für die geschützte Telemetrie eine eigene Abnahme. Ihr öffentlicher Listener behält die Sperre aller Cronrouten. [GitHub-Zeitpläne](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) · [Hetzner-Direkt-App](hetzner-app-direkt-20261212.md)

## Laufender Verbrauch und Kosten

Im inaktiven Zustand entstehen keine laufenden Aufrufe des Produktionsmonitors. Der vorgesehene Takt ergibt im Regelbetrieb 50 Prüfjobs und bis zu 150 App-GETs täglich. Ein 31-Tage-Monat ergibt rechnerisch 1.550 Prüfjobs und bis zu 4.650 App-GETs. Die Morgenlesung läuft in Gruppen von höchstens vier Mandaten. Das Volumen der Datenbanklesungen hängt von der Zahl aktiver Mandate und den vorhandenen Nachweisen ab.

Für die vorgesehenen Standard-Runner in diesem öffentlichen Repository fallen laut GitHub keine berechneten Runner-Minuten an. Der Workflow lädt keine Artefakte hoch und verwendet die bestehenden Benachrichtigungen. Zusätzliche App- und Datenbankkosten lassen sich aus dem Takt allein nicht ableiten. Vor der Aktivierung werden bestehende Kontingente und die tatsächliche Last aus einem ausdrücklich freigegebenen Nur-Lese-Abruf gegen den geplanten Monatsverbrauch geprüft. Aktivierung erst bei belegtem Spielraum ohne Mehrkosten. Vertrags-, Konto- und Rechnungsdaten bleiben in der geschützten Betreiberakte. [GitHub-Abrechnung](https://docs.github.com/en/billing/concepts/product-billing/github-actions)

## Freigabepaket

1. **Code und Kostenrahmen prüfen.** Den exakten PR-Diff unabhängig prüfen und beide Pflichtchecks abschließen. Für einen späteren Code-Merge den regulären Workerwechsel ausdrücklich einbeziehen. Die Kostenprüfung für den geplanten Takt als Teil der Aktivierungsentscheidung quittieren.
2. **Übernahme vorbereiten.** Für die aktuelle App-Herkunft die vorhandene GitHub-Bindung `HELMUT_CRON_SECRET` verwenden. Nach freigegebenem Deployment einen einzelnen autorisierten Nur-Lese-Abruf prüfen. Erwartet sind die exakte Version, fachlich plausible Befunde und ein Payload ohne Kundendaten. Vor der Zeitplanfreigabe den GitHub-Actor und dessen Actions-Fehlerbenachrichtigungen abgleichen. Empfang durch die festgelegte Betreiberperson und ihre Vertretung in einer gesondert autorisierten, synthetischen Zustellprobe quittieren. Ein erfolgreicher HTTP-Aufruf belegt keinen Alarmempfang.
3. **Zeitplan separat aktivieren.** Die beiden vorbereiteten Einträge in `health-watch.yml` übernehmen. Der Produktionsjob benötigt zusätzlich `HELMUT_HEALTH_WATCH_ACTIVE=1` auf `main`. Den nächsten technischen Lauf, den ersten regulären Morgenlauf und die Empfängerquittung kontrollieren. Fehlende, verspätete und unbestimmte Befunde bleiben bis zur lesenden Klärung offen. Der bestehende Briefing-Watchdog mit möglichem Ersatzlauf ist für diese Aktivierung nicht vorgesehen.
4. **Rückweg.** `HELMUT_HEALTH_WATCH_ACTIVE` deaktivieren und den Zeitplan über den normalen PR-Weg entfernen. Einen bereits laufenden lesenden Prüfjob bei Bedarf abbrechen. Bei einem Alarm Diagnose und vorhandene Laufquittungen lesen. Falls der Code selbst zurückgenommen werden muss, den Monitor-PR gezielt mit den üblichen Prüfungen und Betriebsfreigaben revertieren. Der Betreiber entscheidet über jede Reparatur und über den Rückweg der App.

## Lokale Abnahme

`node scripts/lokal.js -- node --test scripts/health-watch-test.js`

Am Code-Commit `f8dc95d7` bestanden alle neun gezielten Gegenproben. Sie nutzen das echte geschützte HTTP-Routing auf Loopback und simulierte Speicher- und App-Antworten. Geprüft sind die Berliner Frist im Sommer und Winter, fehlende und verspätet belegte Ausgaben, unabhängige Quellenlücken, bestätigte kritische Fehler, Ausfall der App, unlesbare Nachweise, die Datenminimierung und der inaktive Zeitplan. Produktive Zeitplanung, Empfang und Verhalten unter regulärer Last werden erst nach Freigabe belegt.
