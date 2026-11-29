# Produktionsfehlerprüfung am 29. November 2026

Geprüft wurden lesende PostgreSQL-Abfragen über die Betriebs-, Queue-, Abruf- und
Archivtabellen, Supabase-Gateway- und PostgreSQL-Protokolle, Worker- und Deployprotokolle
auf Hetzner sowie Vercel-Produktionsprotokolle und GitHub-`main` (`29103429`). Die
Laufbilanz umfasst die letzten 48 Stunden, die Detailprüfung von Aufträgen und
Abrufen die letzten 24 Stunden bis zum jeweiligen Abfragezeitpunkt. Alle Uhrzeiten
sind Berliner Zeit. Die Prüfung hat keine neuen Betriebsaufträge gestartet.

| Befund | Ergebnis |
| --- | --- |
| Warteschlange und Laufabschluss | Die fünf regulären Läufe von 01:00 bis 02:00 haben gespeicherte Abschlüsse auf Hetzner `30fab151`. Die negativen Abschlüsse in den Fenstern um 01:30, 01:45 und 02:00 verteilen sich auf 91, 208 und 170 Aufträge. Alle 469 betrafen Altaufträge ohne identischen aktuellen Abrufbedarf. Das ist die beabsichtigte Wirkung der bereits integrierten Altauftragskorrektur. [#1366](https://github.com/ernisch/helmut-pilot/pull/1366) |
| Artikelzuordnung und Dokumentenanalyse | Sechs reguläre Analyseaufträge waren bis 01:35 erledigt. 134 generische `artikelFehler` aus dem früheren Konfliktpfad waren Neuabschlüsse alter Aufträge, deren jüngster am 23.11. angelegt wurde. Bei 21 jüngeren Eingangsdiagnosen existiert jeweils die exakte Archivzeile. Die jüngste Diagnose betrifft zwei inhaltlich verschiedene Titel derselben Verlagsadresse. Die Titelabweichung bleibt geschützt. Historische native CAS-Zeilen mit ungeklärtem Ausgang und fehlende aktuelle Analysebelege für die bekannten Pflichtoriginale bleiben separat zu beurteilen. |
| Supabase-Verfügbarkeit | Gateway und PostgreSQL belegen zwei Unterbrechungen am 28.11. um 15:46 und 16:49 mit HTTP 521 und den Fehlerklassen `57P03`, `08006` und `PGRST002`. Vier Archivlesungen um 15:46 erhielten 521. Alle vier exakten Archivstände sind inzwischen lesbar. Im zugehörigen Zeitfenster ließ sich keiner dieser vier Archivschlüssel an eine Artikeleingangsdiagnose binden. Der alte Adminlauf um 16:45 hat weiterhin keine Endquittung. Seit dem beauftragten Neustart um 20:04:58 blieb der bei der Prüfung gelesene PostgreSQL-Startzeitpunkt gleich. Ursache der beiden ungeplanten Unterbrechungen bleibt bei Supportticket `SU-573198` offen. [Vorwerte und Erstbelege](pilot-restluecken-20261128.md#erneuter-datenbankausfall-beim-wiederaufnahmelauf) |
| Vercel-Lesezugriffe | Drei 10-Sekunden-Timeouts am 28.11. um 16:47, 20:05 und 20:17 in demselben Lage-Cache-Leser. Im Gateway um 20:05 vier HTTP-200-Antworten für `briefings`, maximal 167 ms Origin-Zeit. Die Zuordnung zu den einzelnen Vercel-Timeouts bleibt offen. Der Primärschlüssel auf `briefings.id` und der Index für Mandat und Slot sind vorhanden. Der jüngste `CANCELED`-Build auf `29103429` wurde laut Buildprotokoll planmäßig wegen eines reinen Dokumentationsdeltas übersprungen. |
| Quellenversorgung | Bis 01:41 seit dem neuen Zähltag 23 erfolgreiche Abrufquittungen, eine leere Antwort und 130 Anbietervertagungen. Das Workerprotokoll bestätigt die Google-News-Minutengrenze. Die gelesenen Abdeckungsquittungen sind teilweise. Geld-, Rechte- und Originalwachen sowie die Bedingungen der separat freigegebenen EU-Wiederaufnahme gelten fort. |

## Reproduzierte Ursachen im Anwendungscode

1. Der gemeinsame Supabase-Transport setzte bei Ablauf der Frist die vollständige
   Abfrage in die Ausnahme. Dadurch schrieb der Briefing-Leser Mandatsfilter in
   das Funktionsprotokoll. Die Meldung enthält jetzt nur den REST-Pfad. Die
   begrenzte Profil-/Quellenwiederaufnahme bindet sich weiterhin an die geprüfte
   Abfrage und die ursprüngliche Frist. Der lokal nachgestellte Vercel-Aufruf
   war mit dem Altcode rot und läuft mit der Korrektur grün.
2. Die Rohartikelpersistenz wandelte auch technische Fehler beim Lesen und
   Schreiben des Archivs in einen terminalen Artikeleingangsfehler um. Ein
   temporärer Speicherausfall bleibt nun ein unbestätigter Quellenabruf für die
   vorhandene Wiederholung mit Backoff. Bereits bestätigte Artikel und ihre
   Fundstellen bleiben nutzbar. Bei verlorenem Schreib-ACK bestätigt das
   bestehende Rücklesen die exakte Archivfassung, sofern sie gespeichert wurde.
   Die Änderung ergänzt keinen Archivschreibversuch. Der sichtbare Archivfehler
   durch inhaltlich abweichende Fassungen bleibt erhalten.

Gezielte Offline-Abnahme mit `scripts/lokal.js`: Briefing-Transportdiagnose
16/16, Supabase-Antwortfrist 10/10, bestehender Briefing-Wiederaufnahmevertrag,
Rohartikel 10/10, Versionskonflikte 14/14, Quellenfälligkeiten 24/24 und
Morgen-Replay 6/6. Kein historischer Laufabschluss oder Analyseauftrag wurde
umgeschrieben.

## Integration und Produktionswirkung

PR #1381 ist seit 01:53 Uhr in `main` (`6d0a56a3`). Die unabhängige Codeabnahme
und beide Pflichtchecks waren am Kopf `a4957faa` erfolgreich. Der Prüfplan
übersprang den eigentlichen Chromium-Lauf planmäßig. [PR #1381](https://github.com/ernisch/helmut-pilot/pull/1381) ·
[Pflicht-CI](https://github.com/ernisch/helmut-pilot/actions/runs/46207786760)

Vercel ist `READY`. Der geschützte Lesezugriff bestätigte den neuen Commit,
Supabase-Betrieb und den exklusiven relationalen Profilpfad. Der normale
Briefing-Leser lieferte HTTP 200 mit dem erwarteten Leerstand vor dem Morgenlauf.
Die konfigurierte Publikationsbindung war Bestandteil der Anfrage. [Vercel-Deployment](https://vercel.com/nohut/helmut-pilot/E2Sb1ZHFQZViD8Z3nEW8gHcFVfmq)

Die Main-CI für `6d0a56a3` ist erfolgreich. Hetzner meldete um 02:10:16
den inzwischen integrierten Stand `b87b58e3` bereit. Der Zwischenmerge #1382
ändert ausschließlich Agentenregeln. `storage.js`, `scalable-pipeline.js` und
`roh-quellenstaende.js` stimmen per SHA-256 mit dem geprüften Reparaturstand
überein. Der Worker meldete null Containerneustarts. [Main-CI](https://github.com/ernisch/helmut-pilot/actions/runs/46208545156) ·
[#1382](https://github.com/ernisch/helmut-pilot/pull/1382)

Der erste reguläre Quellenlauf mit diesem Code startete um 02:15 und hat eine
gespeicherte Endquittung um 02:15:30 mit `success`, 3 erledigten, 17 vertagten
und 0 endgültig fehlgeschlagenen Aufträgen. Die separate Abdeckungsquittung
um 02:15:40 ist `partial`. Der Lauf bestätigt den regulären Betrieb mit dem
Reparaturcode. Die Fehlerfälle selbst wurden in der lokalen Regression geprüft.
Um 02:06 warteten 2.255 fällige Analysen mit freien Versuchen. Die lesende
Prüfung fand zu diesem Zeitpunkt keine aktive oder abgelaufene Joblease.

Die Ursachen der ungeplanten Supabase-Unterbrechungen und der Vercel-Timeouts
bleiben offen. Der volle Kundenmorgen erfordert einen vollständigen, fristgerecht
gespeicherten und über den regulären Kundenleser verfügbaren Betriebsbeleg.
