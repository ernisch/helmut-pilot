# Quellenquittung wartet nicht mehr auf fremde Artikelauftraege (09.12.2026)

**Befund (Production, lesend, 08.12.):** 41 Pflichtquellen, alle `source_fetch` erledigt, aber nur 35 bis zum
Redaktionsschluss 05:45 UTC bestaetigt. Alle Abrufe liefen um 00:01–00:03 UTC erfolgreich.
Die sechs Luecken:

| Quelle | Quittung | Ursache |
| --- | --- | --- |
| `bundestag` | 08:45 UTC | Feed in Stundenschleife `artikelabschluss-noch-offen` |
| `bt-fach-finanzen`, `-wirtschaft-energie`, `-gesundheit`, `-tourismus` | 14:15 UTC | dieselbe Schleife (haengende Artikelkontexte `originalinhalt-fehlt` seit 01.12.) |
| `bt-fach-inneres-heimat` | 00:03 UTC, `teilweise` | Dublette ohne erreichbaren kanonischen Stand; am 08.12. nachmittags bereits behoben (Kommentar in `storage.js`) |

**Ursache:** Die Quittung eines Abrufs vertagte sich, solange ein *fremder* kanonischer Artikelauftrag offen war.
Ein haengender Auftrag wird durch Warten nicht fertig; die Quelle war damit von einem einzelnen Dokument abhaengig.
Frueherer Teilfix (Wartezeit auf halbe Restzeit, Ende der Schleife nach der Frist) liess die Quittung trotzdem
hinter dem Redaktionsschluss entstehen.

**Aenderung** (`lib/helmut/scalable-pipeline.js`, Dubletten-Zweig): ein offener kanonischer Artikelauftrag vertagt
den Abruf nie.
- aktiv (`laeuft` / wartend ohne Fehlertext): Quittung sofort, Analyse an den bestehenden Auftrag gebunden
  (`analyse`), Pflichtanalyse bleibt sichtbar offen bis zum Abschluss;
- haengend (wartend mit Fehlertext): Artikel gilt als abgelegt, bleibt in der Warteschlange sichtbar, Zaehler
  `kanonischHaengend` im Ergebnis. Er blockiert keine unabhaengige Quelle.

**Grenze / Risiko:** Haengende Artikelanalysen zaehlen im Morgenfenster nicht mehr gegen die Quelle. Sie bleiben
in Warteschlange und Tagesrueckstand sichtbar; der Morgenstand `kein-bekannter-rueckstand` sagt nichts ueber sie.
Rueckweg: Revert des PR. Keine Migration, kein Flag, keine Kosten-/Cron-Aenderung.

**Pruefung:** `artikel-versionskonflikt-test` 25/25, Bereichs-Regression 121/121.

## Beobachtung am 09.12. um 02:15 Uhr Berlin

**Teil 1 (Quittung):** `source_fetch` 09.12.: 41/41 Pflichtquellen bis 02:15 quittiert (08.12.: 35/41, Rest bis 15:15), keine
`teilweise`-Quittung. Die vier vertagten `bt-fach-*` quittierten beim naechsten Versuch sofort.

Der ursprüngliche Entwurf von #1590 nannte 434 an Pflichtquittungen
gebundene Analysen, darunter 346 erledigte, 43 Nur-Titel und rund 34
Problemfälle. Daraus leitete er eine vollständige Blockade der
Tagespriorität und eine Toleranzschwelle von 25 Prozent ab.

## Abnahme von #1590 gegen `main` am 10.12.2026

Ein endgültig gescheiterter Auftrag an einer bestätigten Pflichtquittung
setzt den technischen Stand auf `offen`. Damit ist Vollversorgung
gesperrt. Die fachliche Auswahl prüft Tagesanlässe und ihre Quellen
weiterhin. Ohne unabhängig belegten Anlass erscheint ein Lückenzustand.
Mit belegtem Anlass bleibt die Priorität auch bei offenem Stand sichtbar.

Der alte PR-Kopf `3dfe3638` hätte bei 1 von 4 gescheiterten Analysen
`kein-bekannter-rueckstand` gemeldet. Die fachliche Bedeutung des einen
Artikels hängt weder vom Nenner noch von der Fehlerquote ab. Der
Entwurf behandelte außerdem wartende Aufträge mit Fehlertext als
endgültig gescheitert. Das brach die Prüfung für noch wiederholbare
Aufträge in `quellen-stoerfall-morgen-test.js`.

Die Korrektur erhält `offen`. Der Kundenleser und die Briefingansicht
zeigen die Zahl endgültig gescheiterter, an Pflichtabrufe gebundener
Analysen. Noch wartende oder laufende Analysen bleiben offene Arbeit.
Quellenabruf, Mandatsprojektion, Ruhelage, Quellenbindung und
fachliche Auswahl verwenden ihre bestehenden Prüfungen.

## Gezielter Nachweis auf dem Mac

Reproduktion und Wiederholung mit
`node scripts/lokal.js -- node scripts/helmut-lokal.js szenario morgen-artikelluecke --nur-commit`.
Ein synthetischer Morgen mit lokaler PostgreSQL-/PostgREST-Kette
und dem Kundenleser um 07:30 Uhr Berlin. Am Redaktionsschluss wird ein
zweiter, bereits endgültig gescheiterter Analyseauftrag an eine
Pflichtquittung gebunden. Der bereits erfolgreich analysierte
DIP-Vorgang bleibt bestehen. Das Szenario prüft den Produktpfad ab
bestätigtem Queue-Ausgang.

Auf `56a439d5` (Produktcode von `main` `1ee9db31`) waren 6 von 6
Pflichtabrufen bestätigt. Der Kundenleser lieferte eine quittierte
Teilfassung mit einer belegten DIP-Priorität. Die Prüfung schlug fehl,
weil der gescheiterte Artikel im Kundenleser fehlte. Nach der Korrektur
bestand dasselbe Szenario alle 5 Prüfungen und zeigte zusätzlich die
eine gescheiterte Artikelanalyse im Briefing. Die Bereichstests
bestanden mit 17 von 17 für den Versorgungsstand, 12 von 12 für die
kombinierten Morgenstörungen und 138 von 138 für die Briefingansicht.
Sie prüfen unter anderem 1 von 4 und 1 von 5, offene Wiederholung und
den Lückenzustand ohne Tagesanlass.

Rückweg durch Revert des PR. Drei lokale Modellantworten kommen aus
Fixtures (0 USD). Der reguläre Produktionsmorgen bleibt ein eigener
Nachweis.
