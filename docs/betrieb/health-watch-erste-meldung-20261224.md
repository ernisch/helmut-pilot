# Erste Telegram-Störungsmeldung und Wirkung der Quellenkorrekturen (24.12.2026)

Stand: 24.12.2026, 21:50 Uhr Berlin. Rein lesend geprüft (Hetzner-Journal und -Releases, Supabase-Aggregate); keine Schreibvorgänge, keine Läufe oder Trigger ausgelöst.

## Ziel und Stand auf Hetzner

Aktiv: App und Worker `06ada95e054f7c4f1c00f196120910baeb0becb7` (App seit 19:42 Uhr, Worker seit 19:55 Uhr), Website `6ec76fef6fcb6e993e47f02467d90ca671e937b9`; `main` `cbacd454dd21ade26077791004829e308fdaa3fd`. Alle sieben Korrekturen sind Vorfahren von `06ada95e` und damit aktiv:

| Korrektur | App aktiv seit (Berlin) |
| --- | --- |
| #1819 Bundestags-Vorgang | 23.12. 03:12 Uhr |
| #1820 DIP-Themenregel | 22.12. 21:10 Uhr |
| #1825 Kurzmeldungen | 23.12. 08:10 Uhr |
| #1831 Kunde sieht nur Stand | 24.12. 17:10 Uhr |
| #1832 Stand von gestern / Themen in Verwaltung | 24.12. 17:55 Uhr |
| #1835 EU-Rechtsakte/Kleine Anfragen trennen | 24.12. 19:25 Uhr |
| #1836 Artikelfehler | 24.12. 19:42 Uhr (Worker 19:55 Uhr) |

## Die vier Befunde der ersten Meldung (18:18 Uhr Berlin)

1. `analyse-ausgang-ungeklaert`: 339 Reservierungen stehen auf `unbekannt` (296 `validierung-fehlgeschlagen`, 28 `modellfehler`, 9 `absturz-nach-modellstart`, 6 `speicherfehler`), älteste 30.08. In den letzten 24 Stunden kamen 6 hinzu: drei belegt verworfene Modellantworten zu DIP-Sammelübersichten (`vg-sammelübersicht-20261216-3a0dcd`, 20:30 und 21:30 Uhr, `schema-leer:warum_wichtig`), zwei Speicherfehler `breg-quellenfassung-original-nicht-bestaetigt` (01:32 Uhr ein neuer Artikel vor #1836, 20:30 Uhr eine alte Zeile vom 22.08.) und ein `modellfehler:betriebskosten-abschluss-unbestaetigt` (01:47 Uhr). Die drei Ablehnungen stehen in derselben Sperrzeile wie echte unklare Ausgänge; Health Watch zählt jede neue Zeile als neuen Befund (Alarm 19:42 und 21:42 Uhr).
2. `auftraege-terminal-offen`: 2.574 endgültig gescheiterte Aufträge und 986 blockierte (`helmut_jobs_blockiert`: 490 `source_fetch`, 496 `document_understanding`, ältester 18.11.). In 24 Stunden kamen 16 Endfehler hinzu (15 `document_understanding`, 1 `source_fetch`), darunter 6 alte gesperrte Vorgänge (`vorgang-gesperrt [validierung-fehlgeschlagen]`), 4 `quellenstand-nicht-bestaetigt` von vor #1836, 3 `modellausgang-unbekannt` und 2 `modellantwort-verworfen [schema-leer:warum_wichtig]` nach #1836; dazu ein alter CAS-gesperrter Vorgang.
3. `quellenlauf-abschluss-offen`: Der Quellenlauf um 20:45 Uhr Berlin war `partial` (1 Endfehler), der um 21:00 Uhr Berlin ebenso (2 Endfehler, `auftraege-endgueltig-fehlgeschlagen`). Die Läufe um 21:30 und 21:45 Uhr Berlin waren `success` (je 2 verarbeitet, 0 Fehler); seit der Prüfung um 21:42 Uhr Berlin fehlt der Befund. Ursache sind dieselben Endfehler wie unter 2.
4. `warteschlange-kritisch`: 0 laufende Aufträge, 22 wartende, 0 abgelaufene Leases. Kritisch macht die Warteschlange der Altbestand (2.574 endgültige Fehler, 986 blockierte) und das Alter: der älteste wartende Auftrag ist seit 19.12. 01:03 Uhr Berlin offen (ca. 5,9 Tage), mehrere `document_understanding`-Aufträge sind älter als 24 Stunden (überwiegend `herausgeber-nicht-freigegeben`, dazu `themenpruefung-wartet-auf-text`). Zwei am 23.12. um 01:03 Uhr Berlin angelegte Aufträge überschritten am 24.12. um 01:03 Uhr Berlin die 24-Stunden-Marke; daher war der Befund in der ersten Meldung neu.

## Wirkung der Korrekturen in den letzten Quittungen

- Letzte Quellenquittung: `warteschlange-crawl` 21:45 Uhr Berlin `success` (2 verarbeitet, 0 Fehler, 1 vertagt); `quellen-abdeckung` 21:45 Uhr Berlin `partial` mit `eingeschraenkt` (bisherige Abdeckungsgrenze).
- Letzte regelmäßige Briefingquittung: `bf-pilotmandat-morgenlage-2026-12-24`, erzeugt 07:10 Uhr Berlin (vor #1831/#1832/#1835/#1836), Status `incomplete`, Grund `morgenpaket-unvollstaendig`. Die nächste regelmäßige Morgenquittung ist am 25.12. um 07:10 Uhr Berlin fällig.
- #1819: aktiv; kein Auftrag endete seitdem mit `neuere-bundestagsseite` (0 Treffer). Ein positiver Einzelfall in den Quittungen ist nicht belegt.
- #1820: aktiv; `artikelkontext-offen: befund-ohne-grund` tritt seit 22.12. nicht mehr auf (0). Ein Auftrag wurde am 24.12. um 20:30 Uhr Berlin als `titel-only: mandatsthema-nicht-erkannt` vertagt; die wartenden Rechte-Fälle (`herausgeber-nicht-freigegeben`) bleiben offen.
- #1825: aktiv; seit 23.12. 08:10 Uhr Berlin 49 neue hib-Dokumente. 48 sind mit genau einem Wissensobjekt verknüpft; ein Dokument (angelegt 24.12. 01:15 Uhr Berlin) hängt an einem alten Vorgang vom 14.12. und an einem neuen vom 24.12. 02:18 Uhr Berlin. Dieser eine Fall ist offen; ein Feedauszug-Doppel wie in #1825 ist nicht belegt.
- #1835: aktiv; nach 19:25 Uhr Berlin kein neuer `vorgang-gesperrt`-Endfehler (letzter 03:00 Uhr Berlin) und keine neuen Konfliktmeldungen `eurlex-rechtsaktkonflikt`/`kleine-anfrage-konflikt`.
- #1836: aktiv; seit 19:42/19:55 Uhr Berlin kein neuer `quellenstand-nicht-bestaetigt` (11 Treffer alle vorher, letzter 16:00 Uhr Berlin) und kein `quellenkontext-hostwechsel`. Offen: drei abgelehnte Antworten zu DIP-Sammelübersichten (`schema-leer:warum_wichtig`), zwei weiterhin auf Text wartende Aufträge (`themenpruefung-wartet-auf-text`, Stand 20:30 Uhr Berlin), ein alter Speicherfehler `breg-quellenfassung-original-nicht-bestaetigt` (Zeile vom 22.08.) und ein alter CAS-gesperrter Vorgang als Endfehler.
- #1831/#1832: aktiv; die ausgelieferte App nennt `?v=06ada95e…`, `client.js` enthält beide Anzeigetexte. Die letzte regelmäßige Briefingquittung stammt von vor der Übernahme; die Wirkung im Kundenbriefing ist erst mit der Ausgabe am 25.12. belegbar.

## Offene Punkte und nächster Schritt

- DIP-Sammelübersichten erzeugen weiter abgelehnte Modellantworten (`schema-leer:warum_wichtig`) und damit neue `unbekannt`-Zeilen, Endfehler und Telegram-Alarme. Ob die Überwachung belegt verworfene Antworten weiterhin als `analyse-ausgang-ungeklaert` zählen soll, ist eine offene Entscheidung; dafür wurde nichts geändert.
- Zwei Aufträge warten seit 20:30 Uhr Berlin auf `themenpruefung-wartet-auf-text`; beim nächsten regulären Lauf prüfen, ob `originaltexte.nachlesen` den Text liefert oder ein eigener Blocker bleibt.
- Die wartenden Fälle mit `herausgeber-nicht-freigegeben` und die alten gesperrten Vorgänge brauchen eine Betreiberentscheidung (Rechte/Ersatzquelle bzw. Entsperren); nichts davon wurde geändert.
- Nächste Prüfung: Briefingquittung und Anzeige am 25.12. ab 07:10 Uhr Berlin (#1831/#1832), danach die drei offenen Health-Watch-Befunde und den einen hib-Mehrfachfall.

Kein Code-, Daten-, Flag-, Cron-, Budget-, Migrations- oder Deploymenteingriff in dieser Prüfung.
