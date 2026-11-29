# Produktionsfehlerprüfung am 29. November 2026

Geprüft wurden lesende PostgreSQL-Abfragen über die Betriebs-, Queue-, Abruf- und
Archivtabellen, Supabase-Gateway- und PostgreSQL-Protokolle, Worker- und Deployprotokolle
auf Hetzner sowie Vercel-Produktionsprotokolle und GitHub-`main` (`29103429`). Die
Laufbilanz umfasst die letzten 48 Stunden, die Detailprüfung von Aufträgen und
Abrufen die letzten 24 Stunden bis zum jeweiligen Abfragezeitpunkt. Alle Uhrzeiten
sind Berliner Zeit. Die Prüfung hat keine neuen Betriebsaufträge gestartet.

| Befund | Ergebnis |
| --- | --- |
| Warteschlange und Laufabschluss | Die drei regulären Läufe um 01:00, 01:15 und 01:30 haben gespeicherte Abschlüsse auf Hetzner `30fab151`. Um 01:30 waren 9 Aufträge erledigt und 61 vertagt. Alle 91 negativen Endabschlüsse in diesem Lauf entfielen auf Altaufträge ohne identischen aktuellen Abrufbedarf. Das ist die beabsichtigte Wirkung der bereits integrierten Altauftragskorrektur [#1365](https://github.com/ernisch/helmut-pilot/pull/1365). Um 01:41 gab es seit 01:00 keine anderen terminalen Queue-Abschlüsse mit Fehlerstatus. |
| Artikelzuordnung und Dokumentenanalyse | Sechs reguläre Analyseaufträge waren bis 01:35 erledigt. 134 generische `artikelFehler` aus dem früheren Konfliktpfad waren Neuabschlüsse alter Aufträge, deren jüngster am 23.11. angelegt wurde. Bei 21 jüngeren Eingangsdiagnosen existiert jeweils die exakte Archivzeile. Die jüngste Diagnose betrifft zwei inhaltlich verschiedene Titel derselben Verlagsadresse. Die Titelabweichung bleibt geschützt. Historische native CAS-Zeilen mit ungeklärtem Ausgang und fehlende aktuelle Analysebelege für die bekannten Pflichtoriginale bleiben separat zu beurteilen. |
| Supabase-Verfügbarkeit | Gateway und PostgreSQL belegen zwei Unterbrechungen am 28.11. um 15:46 und 16:49 mit HTTP 521 und den Fehlerklassen `57P03`, `08006` und `PGRST002`. Der alte Adminlauf um 16:45 hat weiterhin keine Endquittung. Seit dem beauftragten Neustart um 20:04:58 blieb der bei der Prüfung gelesene PostgreSQL-Startzeitpunkt gleich. Ursache der beiden ungeplanten Unterbrechungen bleibt bei Supportticket `SU-573198` offen. [Vorwerte und Erstbelege](pilot-restluecken-20261128.md#erneuter-datenbankausfall-beim-wiederaufnahmelauf). |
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
umgeschrieben. Der Produktionsnachweis umfasst den vorgesehenen Rollout und
eine lesende Kontrolle eines späteren regulären Laufs. Die genaue technische
Ursache der Vercel-Transportzeitüberschreitungen und ein vollständiges
fristgerechtes Kundenmorgenpaket bleiben eigenständige Nachweise.
